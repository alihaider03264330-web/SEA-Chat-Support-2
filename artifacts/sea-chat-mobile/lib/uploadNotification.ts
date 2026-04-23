import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

const CHANNEL_ID = "uploads";
let channelEnsured = false;

async function ensureChannel(): Promise<void> {
  if (channelEnsured) return;
  if (Platform.OS === "android") {
    try {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: "File uploads",
        importance: Notifications.AndroidImportance.LOW,
        sound: null,
        vibrationPattern: [0],
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        showBadge: false,
      });
    } catch {}
  }
  channelEnsured = true;
}

const activeIds = new Map<string, string>();
const lastShownAt = new Map<string, number>();
const lastShownPct = new Map<string, number>();

// Minimum interval between notification updates per upload (ms). Progress
// callbacks fire ~10×/sec from native code; re-scheduling that often blocks the
// JS thread and slows the whole UI. 1.2 s is fast enough to feel live but cheap
// enough not to throttle the rest of the app.
const NOTIF_THROTTLE_MS = 1200;

export async function showUploadNotification(
  uploadId: string,
  fileName: string,
  percent: number
): Promise<void> {
  const safePct = Math.max(0, Math.min(100, Math.round(percent)));
  const now = Date.now();
  const last = lastShownAt.get(uploadId) ?? 0;
  const lastPct = lastShownPct.get(uploadId) ?? -1;

  // Always show the very first update (so the notification appears immediately)
  // and the final 100% update. In between, throttle by both time AND
  // percentage delta — never re-schedule unless the percent has actually
  // changed by at least 1 point.
  const isFirst = !activeIds.has(uploadId);
  const isFinal = safePct >= 100;
  if (!isFirst && !isFinal) {
    if (now - last < NOTIF_THROTTLE_MS) return;
    if (safePct === lastPct) return;
  }

  lastShownAt.set(uploadId, now);
  lastShownPct.set(uploadId, safePct);

  try {
    await ensureChannel();
    const id = await Notifications.scheduleNotificationAsync({
      identifier: activeIds.get(uploadId),
      content: {
        title: `Uploading ${fileName}`,
        body: `${safePct}% complete — keeps running in background`,
        sticky: true,
        autoDismiss: false,
        priority: Notifications.AndroidNotificationPriority.LOW,
        data: { uploadId, kind: "upload-progress" },
      },
      trigger: null,
    });
    activeIds.set(uploadId, id);
  } catch {}
}

export async function clearUploadNotification(uploadId: string): Promise<void> {
  const id = activeIds.get(uploadId);
  if (id) {
    try {
      await Notifications.dismissNotificationAsync(id);
    } catch {}
    activeIds.delete(uploadId);
  }
  lastShownAt.delete(uploadId);
  lastShownPct.delete(uploadId);
}

export async function showUploadCompleteNotification(
  uploadId: string,
  fileName: string
): Promise<void> {
  await clearUploadNotification(uploadId);
  try {
    await ensureChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "Upload complete",
        body: fileName,
        priority: Notifications.AndroidNotificationPriority.DEFAULT,
      },
      trigger: null,
    });
  } catch {}
}
