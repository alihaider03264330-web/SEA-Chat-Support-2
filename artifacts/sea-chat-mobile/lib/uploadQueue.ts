import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { push, ref } from "firebase/database";
import { rtdb } from "./firebase";
import {
  showUploadNotification,
  clearUploadNotification,
  showUploadCompleteNotification,
} from "./uploadNotification";

export interface PendingUpload {
  id: string;
  uri: string;
  fileName: string;
  mimeType: string;
  fileType: "image" | "pdf" | "voice" | "video";
  senderId: string;
  receiverId: string;
  chatId: string;
  rtdbKey: string | null;
  timestamp: string;
  retries: number;
  uploadedChunks?: number;
  totalChunks?: number;
}

const QUEUE_KEY = "sea_upload_queue_v2";
const MAX_RETRIES = 3;
// 2 MB per chunk — base64 → ~2.7 MB body. Small enough that reading + holding
// in JS memory doesn't OOM the engine. The 16 MB chunks we used before created
// huge base64 strings (16 MB × 12 parallel = ~250 MB JS heap) which crashed
// uploads at 1% on real Android phones.
export const CHUNK_SIZE = 2 * 1024 * 1024;

export async function enqueueUpload(
  item: Omit<PendingUpload, "retries">
): Promise<void> {
  const queue = await getUploadQueue();
  queue.push({ ...item, retries: 0 });
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export async function getUploadQueue(): Promise<PendingUpload[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as PendingUpload[]) : [];
  } catch {
    return [];
  }
}

export async function dequeueUpload(id: string): Promise<void> {
  const queue = await getUploadQueue();
  await AsyncStorage.setItem(
    QUEUE_KEY,
    JSON.stringify(queue.filter((q) => q.id !== id))
  );
}

export async function updateUploadChunks(
  id: string,
  uploadedChunks: number,
  totalChunks: number
): Promise<void> {
  const queue = await getUploadQueue();
  const updated = queue.map((q) =>
    q.id === id ? { ...q, uploadedChunks, totalChunks } : q
  );
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
}

export async function incrementUploadRetry(id: string): Promise<boolean> {
  const queue = await getUploadQueue();
  const updated = queue.map((q) =>
    q.id === id ? { ...q, retries: q.retries + 1 } : q
  );
  const item = updated.find((q) => q.id === id);
  if (item && item.retries >= MAX_RETRIES) {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify(updated.filter((q) => q.id !== id))
    );
    return false;
  }
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
  return true;
}

export async function clearUploadQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY);
}

export interface UploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export function uploadWithProgress(
  url: string,
  uri: string,
  fileName: string,
  mimeType: string,
  fileType: string,
  token: string,
  onProgress?: (progress: UploadProgress) => void,
  xhrRef?: { current: XMLHttpRequest | null }
): Promise<{ url: string; fileName: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    if (xhrRef) xhrRef.current = xhr;

    // Report 1% immediately so the UI shows progress has started
    if (onProgress) onProgress({ loaded: 0, total: 100, percent: 1 });

    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    if (xhr.upload && onProgress) {
      xhr.upload.addEventListener("progress", (e) => {
        if (e.lengthComputable) {
          const pct = Math.round((e.loaded / e.total) * 100);
          onProgress({
            loaded: e.loaded,
            total: e.total,
            // Clamp to min 1% so it never goes back to 0
            percent: Math.max(1, pct),
          });
        }
      });
    }

    xhr.onload = () => {
      if (xhrRef) xhrRef.current = null;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const json = JSON.parse(xhr.responseText);
          resolve({ url: json.url, fileName: json.fileName });
        } catch {
          reject(new Error("Invalid server response"));
        }
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      if (xhrRef) xhrRef.current = null;
      reject(new Error("Network error during upload"));
    };
    xhr.ontimeout = () => {
      if (xhrRef) xhrRef.current = null;
      reject(new Error("Upload timed out"));
    };
    xhr.onabort = () => {
      if (xhrRef) xhrRef.current = null;
      reject(new Error("Upload cancelled"));
    };

    xhr.timeout = 60 * 60 * 1000;

    const formData = new FormData();
    formData.append("file", { uri, name: fileName, type: mimeType } as unknown as Blob);
    formData.append("type", fileType);
    xhr.send(formData);
  });
}

async function getServerChunks(apiDomain: string, uploadId: string, token: string): Promise<Set<number>> {
  try {
    const res = await fetch(`https://${apiDomain}/api/media/upload/chunk-status/${uploadId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return new Set();
    const data = await res.json() as { uploadedChunks: number[] };
    return new Set(data.uploadedChunks ?? []);
  } catch {
    return new Set();
  }
}

// Retry a single chunk fetch up to maxAttempts times with exponential backoff + timeout
async function uploadChunkWithRetry(
  chunkUrl: string,
  body: string,
  token: string,
  chunkIndex: number,
  cancelSignal?: AbortSignal,
  maxAttempts = 5
): Promise<{ done: boolean; url?: string; fileName?: string }> {
  let lastErr: Error = new Error("Unknown error");
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    // Bail immediately if user cancelled
    if (cancelSignal?.aborted) throw new Error("Upload cancelled");
    try {
      // 45-second per-chunk timeout — avoids hanging forever on a dead connection
      const timeoutCtrl = new AbortController();
      const tid = setTimeout(() => timeoutCtrl.abort(), 45_000);
      // Abort on user cancel OR timeout — whichever fires first
      const onCancel = () => timeoutCtrl.abort();
      cancelSignal?.addEventListener("abort", onCancel);
      try {
        const response = await fetch(chunkUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body,
          signal: timeoutCtrl.signal,
        });
        clearTimeout(tid);
        cancelSignal?.removeEventListener("abort", onCancel);
        if (cancelSignal?.aborted) throw new Error("Upload cancelled");
        if (response.ok) {
          return await response.json() as { done: boolean; url?: string; fileName?: string };
        }
        // Don't retry on terminal server errors — throw immediately so the caller
        // can fall back to simple upload instead of waiting through 5 retries
        if (response.status === 404 || response.status === 401 || response.status === 403) {
          throw new Error(`Chunk ${chunkIndex} HTTP ${response.status}`);
        }
        lastErr = new Error(`Chunk ${chunkIndex} HTTP ${response.status}`);
      } finally {
        clearTimeout(tid);
        cancelSignal?.removeEventListener("abort", onCancel);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("cancelled") || msg.includes("aborted")) throw err;
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
    if (attempt < maxAttempts) {
      // Exponential backoff: 1s, 2s, 4s, 8s
      await new Promise((res) => setTimeout(res, 1000 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastErr;
}

export async function uploadInChunks(
  apiDomain: string,
  uploadId: string,
  uri: string,
  fileName: string,
  fileType: string,
  token: string,
  onProgress?: (progress: UploadProgress) => void,
  signal?: AbortSignal,
  startFromChunk = 0
): Promise<{ url: string; fileName: string }> {
  const info = await FileSystem.getInfoAsync(uri, { size: true });
  if (!info.exists) throw new Error("File not found for upload");
  const fileSize = (info as any).size as number ?? 0;
  if (fileSize === 0) throw new Error("File is empty");

  const totalChunks = Math.ceil(fileSize / CHUNK_SIZE);
  const chunkUrl = `https://${apiDomain}/api/media/upload/chunk`;

  // Report 1% immediately so UI shows progress has started
  if (onProgress) onProgress({ loaded: 0, total: fileSize, percent: 1 });

  // Verify with server which chunks are already uploaded (true resume)
  let serverChunks = new Set<number>();
  if (startFromChunk > 0) {
    serverChunks = await getServerChunks(apiDomain, uploadId, token);
  }

  // Determine which chunks still need to be uploaded
  const pendingChunks: number[] = [];
  for (let i = 0; i < totalChunks; i++) {
    if (!serverChunks.has(i)) {
      pendingChunks.push(i);
    }
  }

  const alreadyDoneCount = totalChunks - pendingChunks.length;

  if (onProgress && alreadyDoneCount > 0) {
    const doneBytes = Math.min(alreadyDoneCount * CHUNK_SIZE, fileSize);
    onProgress({
      loaded: doneBytes,
      total: fileSize,
      percent: Math.max(1, Math.round((doneBytes / fileSize) * 100)),
    });
  }

  if (pendingChunks.length === 0) {
    // All chunks already on server — trigger assembly by re-sending last chunk
    pendingChunks.push(totalChunks - 1);
  }

  let uploadedCount = alreadyDoneCount;
  let lastResult: { done: boolean; url?: string; fileName?: string } | null = null;

  // 3-way parallelism keeps total in-flight memory below ~10 MB while still
  // saturating typical mobile bandwidth. 12-way caused OOMs on real devices.
  const PARALLEL = 3;

  for (let batchStart = 0; batchStart < pendingChunks.length; batchStart += PARALLEL) {
    // Check for cancel only between batches (not mid-batch) for clean cancellation
    if (signal?.aborted) throw new Error("Upload cancelled");

    const batch = pendingChunks.slice(batchStart, batchStart + PARALLEL);

    const batchResults = await Promise.all(
      batch.map(async (chunkIndex) => {
        if (signal?.aborted) throw new Error("Upload cancelled");

        const position = chunkIndex * CHUNK_SIZE;
        const length = Math.min(CHUNK_SIZE, fileSize - position);

        const chunkB64 = await FileSystem.readAsStringAsync(uri, {
          encoding: FileSystem.EncodingType.Base64,
          position,
          length,
        });

        if (signal?.aborted) throw new Error("Upload cancelled");

        const body = JSON.stringify({
          uploadId,
          chunkIndex,
          totalChunks,
          chunk: chunkB64,
          fileName,
          fileType,
        });

        // Each chunk retries independently — one bad chunk won't kill the whole upload
        return uploadChunkWithRetry(chunkUrl, body, token, chunkIndex, signal, 5);
      })
    );

    uploadedCount += batch.length;
    for (const r of batchResults) {
      if (r) lastResult = r;
    }

    if (onProgress) {
      const completedBytes = Math.min(uploadedCount * CHUNK_SIZE, fileSize);
      onProgress({
        loaded: completedBytes,
        total: fileSize,
        percent: Math.round((completedBytes / fileSize) * 100),
      });
    }
  }

  if (!lastResult?.done || !lastResult.url) {
    throw new Error("Upload incomplete — server did not confirm assembly");
  }

  return { url: lastResult.url, fileName: lastResult.fileName || fileName };
}

let _isProcessingGlobal = false;

export function isGlobalQueueProcessing(): boolean {
  return _isProcessingGlobal;
}

export async function processGlobalUploadQueue(
  token: string,
  senderId: string,
  apiBase?: string
): Promise<void> {
  if (_isProcessingGlobal) return;
  _isProcessingGlobal = true;
  try {
    const queue = await getUploadQueue();
    const myPending = queue.filter((q) => q.senderId === senderId);
    if (myPending.length === 0) return;

    const apiDomain = process.env.EXPO_PUBLIC_DOMAIN!;

    for (const item of myPending) {
      try {
        // Verify file still exists on disk — if the user cleared their storage
        // there's nothing we can do, so drop the item.
        const info = await FileSystem.getInfoAsync(item.uri);
        if (!info.exists) {
          await dequeueUpload(item.id);
          await clearUploadNotification(item.id);
          continue;
        }

        showUploadNotification(item.id, item.fileName, 1).catch(() => {});

        // Use the same chunked + resumable uploader. It will check with the server
        // which chunks are already there and only re-upload the missing ones.
        const startChunk = item.uploadedChunks ?? 0;
        const json = await uploadInChunks(
          apiDomain,
          item.id,
          item.uri,
          item.fileName,
          item.fileType,
          token,
          (progress) => {
            const totalChunks = item.totalChunks ?? Math.max(1, Math.ceil(((info as any).size ?? 0) / CHUNK_SIZE));
            const doneChunks = Math.floor((progress.percent / 100) * totalChunks);
            updateUploadChunks(item.id, doneChunks, totalChunks).catch(() => {});
            showUploadNotification(item.id, item.fileName, progress.percent).catch(() => {});
          },
          undefined,
          startChunk
        );

        const resolvedFileName = item.fileName || json.fileName || null;

        const newMsgRef = await push(ref(rtdb, `/chats/${item.chatId}/messages`), {
          sender: item.senderId,
          receiver: item.receiverId,
          message: json.url,
          type: item.fileType,
          fileName: resolvedFileName,
          isSeen: false,
          timestamp: item.timestamp,
        });

        if (apiBase && newMsgRef.key) {
          fetch(`${apiBase}/messages`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              sender: item.senderId,
              receiver: item.receiverId,
              message: json.url,
              type: item.fileType,
              fileName: resolvedFileName,
            }),
          }).catch(() => {});
        }

        await dequeueUpload(item.id);
        await clearUploadNotification(item.id);
        await showUploadCompleteNotification(item.id, item.fileName);
        FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
      } catch {
        // Leave in queue — chunked uploader supports true resume next time.
        // Bump the retry counter so we don't loop forever on a permanently-bad item.
        const shouldRetry = await incrementUploadRetry(item.id);
        if (!shouldRetry) {
          await dequeueUpload(item.id);
          await clearUploadNotification(item.id);
        }
      }
    }
  } finally {
    _isProcessingGlobal = false;
  }
}
