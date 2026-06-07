import { get, ref, set } from "firebase/database";

import { rtdb } from "./firebase";

// ─────────────────────────────────────────────────────────────────────────
// Serverless push notifications for SEA CHAT.
//
// The mobile app delivers chat messages directly through Firebase RTDB and
// never routes them through the API server (which is a separate Postgres-backed
// system used by the web client). That means the server can neither see a
// mobile-sent message nor look up the recipient's push token, so it can never
// fire a notification for a mobile→mobile message.
//
// To make notifications work within the architecture the mobile app already
// uses, we:
//   1. Store each user's Expo push token in RTDB at /pushTokens/{userId}.
//   2. When a user sends a message, the SENDER reads the recipient's token
//      from RTDB and calls Expo's push API directly. No backend involved.
//
// Expo's push endpoint is public and requires no auth — anyone holding a valid
// ExponentPushToken can deliver to that device, which is acceptable here.
// ─────────────────────────────────────────────────────────────────────────

interface StoredPushToken {
  token?: string;
  updatedAt?: number;
}

/**
 * Persist this device's Expo push token to RTDB so other users can deliver
 * notifications to it. Safe to call repeatedly (e.g. on every foreground).
 */
export async function savePushTokenToRTDB(userId: string, token: string): Promise<void> {
  if (!userId || !token) return;
  try {
    await set(ref(rtdb, `/pushTokens/${userId}`), {
      token,
      updatedAt: Date.now(),
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[push] savePushTokenToRTDB failed:", err);
  }
}

/**
 * Remove this device's token (called on logout) so we stop receiving pushes.
 */
export async function clearPushTokenFromRTDB(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await set(ref(rtdb, `/pushTokens/${userId}`), null);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[push] clearPushTokenFromRTDB failed:", err);
  }
}

/**
 * Look up a recipient's push token in RTDB and send them an Expo push.
 * Fire-and-forget: never throws, just logs on failure.
 */
export async function sendChatPush(
  receiverId: string,
  title: string,
  body: string,
  data: Record<string, unknown>,
): Promise<void> {
  if (!receiverId) return;
  try {
    const snap = await get(ref(rtdb, `/pushTokens/${receiverId}`));
    const val = snap.val() as StoredPushToken | null;
    const to = val?.token;
    if (!to || !to.startsWith("ExponentPushToken[")) {
      // Recipient has no registered device — nothing to deliver to.
      return;
    }

    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to,
        title,
        body,
        data,
        sound: "default",
        priority: "high",
        channelId: "messages",
        _contentAvailable: true,
      }),
    });

    if (!res.ok) {
      // eslint-disable-next-line no-console
      console.warn("[push] Expo push HTTP error:", res.status);
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn("[push] sendChatPush failed:", err);
  }
}

/**
 * Build a short notification preview body from a message's type/content,
 * mirroring the server-side formatting so notifications look consistent.
 */
export function buildPushPreview(type: string, message: string, fileName?: string | null): string {
  switch (type) {
    case "text":
      return message.length > 100 ? message.slice(0, 100) + "…" : message;
    case "image":
    case "images":
      return "📷 Sent a photo";
    case "pdf":
      return `📄 ${fileName || "Sent a document"}`;
    case "voice":
      return "🎤 Sent a voice note";
    case "video":
      return "🎥 Sent a video";
    default:
      return "Sent you a message";
  }
}
