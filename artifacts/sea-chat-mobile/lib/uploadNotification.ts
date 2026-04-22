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

export async function showUploadNotification(
  uploadId: string,
  fileName: string,
  percent: number
): Promise<void> {
  try {
    await ensureChannel();
    const safePct = Math.max(0, Math.min(100, Math.round(percent)));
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
