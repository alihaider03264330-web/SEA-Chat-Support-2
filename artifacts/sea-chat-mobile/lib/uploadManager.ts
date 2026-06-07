import { push, ref } from "firebase/database";
import { Platform, AppState } from "react-native";
import * as Notifications from "expo-notifications";

import { rtdb } from "./firebase";
import { buildPushPreview, sendChatPush } from "./pushNotify";
import { uploadToFirebaseStorageNative } from "./firebaseStorageUploadNative";
import { showUploadNotification, clearUploadNotification, showUploadCompleteNotification } from "./uploadNotification";
import type { UploadProgress } from "./uploadQueue";

export type UploadStatus = "uploading" | "done" | "error" | "cancelled";
export type UploadFileType = "image" | "video" | "pdf" | "voice";

export interface ActiveUpload {
  id: string;
  chatId: string;
  senderId: string;
  receiverId: string;
  fileName: string;
  fileType: UploadFileType;
  mimeType: string;
  uri: string;
  fileSize?: number;
  replyTo?: unknown;
  timestamp: string;
  percent: number;
  status: UploadStatus;
  error?: string;
}

interface InternalUpload extends ActiveUpload {
  abort: AbortController;
}

type Listener = (uploads: ActiveUpload[]) => void;

const _uploads = new Map<string, InternalUpload>();
const _listeners = new Set<Listener>();

function snapshotPublic(u: InternalUpload): ActiveUpload {
  const { abort: _abort, ...pub } = u;
  return pub;
}

let _emitTimer: ReturnType<typeof setTimeout> | null = null;
let _emitPending = false;
const EMIT_THROTTLE_MS = 150;

function doEmit(): void {
  const snap = Array.from(_uploads.values()).map(snapshotPublic);
  for (const l of _listeners) {
    try { l(snap); } catch {}
  }
}

// Throttled emit. Native upload progress callbacks fire ~10×/sec. Without
// throttling, each tick forces React to re-render the entire chat screen
// (2000+ LOC), which throttles the JS thread enough to noticeably slow the
// actual upload (uploadAsync's native progress dispatch is itself queued on
// the JS bridge). 150 ms feels live to the eye but gives React ~6 fps of
// state churn instead of 60+.
function emit(immediate = false): void {
  if (immediate) {
    if (_emitTimer) { clearTimeout(_emitTimer); _emitTimer = null; }
    _emitPending = false;
    doEmit();
    return;
  }
  if (_emitTimer) { _emitPending = true; return; }
  doEmit();
  _emitTimer = setTimeout(() => {
    _emitTimer = null;
    if (_emitPending) {
      _emitPending = false;
      doEmit();
    }
  }, EMIT_THROTTLE_MS);
}

/**
 * Subscribe to upload state changes. Returns an unsubscribe function.
 * Unsubscribing does NOT cancel any uploads — the manager owns them
 * independently of any React component.
 */
export function subscribe(listener: Listener): () => void {
  _listeners.add(listener);
  // Push current state immediately so subscribers don't see a stale empty list
  listener(Array.from(_uploads.values()).map(snapshotPublic));
  return () => { _listeners.delete(listener); };
}

/** All uploads currently active for a particular chat (one-on-one canonical id). */
export function getActiveForChat(chatId: string): ActiveUpload[] {
  return Array.from(_uploads.values())
    .filter((u) => u.chatId === chatId)
    .map(snapshotPublic);
}

export function getAllActive(): ActiveUpload[] {
  return Array.from(_uploads.values()).map(snapshotPublic);
}

/** Cancel a specific upload. The native task is aborted; notification is cleared. */
export function cancelUpload(id: string): void {
  const u = _uploads.get(id);
  if (!u) return;
  u.status = "cancelled";
  try { u.abort.abort(); } catch {}
  _uploads.delete(id);
  clearUploadNotification(id).catch(() => {});
  emit(true);
}

export interface StartUploadOpts {
  chatId: string;
  senderId: string;
  receiverId: string;
  senderName?: string;
  uri: string;
  fileName: string;
  fileType: UploadFileType;
  mimeType: string;
  fileSize?: number;
  replyTo?: unknown;
}

/**
 * Begin an upload. Returns the generated upload id immediately — the upload
 * runs to completion (or failure) in the background, independent of whichever
 * React component called this. On success, the message is pushed to RTDB by
 * the manager itself, so the caller can navigate away safely.
 *
 * A persistent OS notification is shown for the duration of the upload. On
 * Android this also extends background execution time when the app is
 * backgrounded (the OS gives processes with an ongoing notification longer
 * before it kills them).
 */
export function startUpload(opts: StartUploadOpts): string {
  const id = `up_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const timestamp = new Date().toISOString();
  const abort = new AbortController();

  const internal: InternalUpload = {
    id,
    chatId: opts.chatId,
    senderId: opts.senderId,
    receiverId: opts.receiverId,
    fileName: opts.fileName,
    fileType: opts.fileType,
    mimeType: opts.mimeType,
    uri: opts.uri,
    fileSize: opts.fileSize,
    replyTo: opts.replyTo,
    timestamp,
    percent: 1,
    status: "uploading",
    abort,
  };
  _uploads.set(id, internal);
  emit(true);

  // Fire the persistent notification immediately. This is what keeps the
  // process alive longer on Android when the app is backgrounded.
  showUploadNotification(id, opts.fileName, 1).catch(() => {});

  // Kick off the native streamed upload. We deliberately do NOT await — the
  // caller returns immediately and the work continues in the background.
  void (async () => {
    try {
      const fb = await uploadToFirebaseStorageNative(
        opts.uri,
        id,
        opts.fileName,
        opts.fileType,
        opts.mimeType,
        (p: UploadProgress) => {
          const current = _uploads.get(id);
          if (!current || current.status !== "uploading") return;
          current.percent = p.percent;
          emit();
          showUploadNotification(id, opts.fileName, p.percent).catch(() => {});
        },
        abort.signal,
      );

      // If user cancelled while we were uploading, swallow the result.
      const stillActive = _uploads.get(id);
      if (!stillActive || stillActive.status === "cancelled") return;

      // Push the message into Firebase RTDB ourselves. The chat screen may
      // have unmounted by now — that's fine, the recipient still gets it.
      const body: Record<string, unknown> = {
        sender: opts.senderId,
        receiver: opts.receiverId,
        message: fb.url,
        type: opts.fileType,
        fileName: opts.fileName,
        isSeen: false,
        timestamp,
      };
      if (typeof opts.fileSize === "number" && opts.fileSize > 0) body.fileSize = opts.fileSize;
      if (opts.replyTo) body.replyTo = opts.replyTo;

      try {
        await push(ref(rtdb, `/chats/${opts.chatId}/messages`), body);
      } catch (pushErr) {
        // RTDB push failed — surface as upload error so user can retry
        const cur = _uploads.get(id);
        if (cur) {
          cur.status = "error";
          cur.error = pushErr instanceof Error ? pushErr.message : "Failed to send message after upload";
          emit(true);
        }
        clearUploadNotification(id).catch(() => {});
        // Leave it in the map briefly so subscribers can show the error, then clean up
        setTimeout(() => { _uploads.delete(id); emit(true); }, 8000);
        return;
      }

      // Notify the recipient directly via Expo push (serverless).
      void sendChatPush(
        opts.receiverId,
        opts.senderName || "New Message",
        buildPushPreview(opts.fileType, "", opts.fileName),
        { userId: opts.senderId, userName: opts.senderName },
      );

      // Success — mark done, briefly show in UI, then clean up.
      stillActive.status = "done";
      stillActive.percent = 100;
      emit(true);

      clearUploadNotification(id).catch(() => {});
      // Only flash a "complete" notification if the app is NOT in the foreground —
      // foreground users can already see the message land in the chat.
      if (Platform.OS === "android" && AppState.currentState !== "active") {
        showUploadCompleteNotification(id, opts.fileName).catch(() => {});
      }

      // Remove from manager after a short delay so the "sent" state can render
      setTimeout(() => { _uploads.delete(id); emit(true); }, 1500);
    } catch (err) {
      const cur = _uploads.get(id);
      if (!cur) return;
      const msg = err instanceof Error ? err.message : String(err);
      const wasCancelled = cur.status === "cancelled" || msg.toLowerCase().includes("cancel");
      if (wasCancelled) {
        _uploads.delete(id);
        emit(true);
        clearUploadNotification(id).catch(() => {});
        return;
      }
      cur.status = "error";
      cur.error = msg || "Upload failed";
      emit(true);
      clearUploadNotification(id).catch(() => {});
      // Notify the user with a heads-up that the upload failed even if app is backgrounded
      if (Platform.OS === "android") {
        Notifications.scheduleNotificationAsync({
          content: {
            title: "Upload failed",
            body: `${opts.fileName}: ${msg.slice(0, 120)}`,
            priority: Notifications.AndroidNotificationPriority.DEFAULT,
          },
          trigger: null,
        }).catch(() => {});
      }
      // Keep error visible for 10s, then drop
      setTimeout(() => { _uploads.delete(id); emit(true); }, 10_000);
    }
  })();

  return id;
}

/** Cancel every active upload (used on logout). */
export function cancelAllUploads(): void {
  for (const id of Array.from(_uploads.keys())) cancelUpload(id);
}
