import { Router } from "express";
import { db } from "@workspace/db";
import { messagesTable, usersTable } from "@workspace/db/schema";
import { and, or, eq, asc, inArray, count, isNull } from "drizzle-orm";
import { getSocket } from "../socket";

const router = Router();

function maskSensitiveData(text: string): string {
  const phoneRegex = /(?:\+92|0|92)[0-9]{10,11}|\b\d{10,11}\b/g;
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,4}/g;
  return text
    .replace(phoneRegex, "[Number Hidden by SEA]")
    .replace(emailRegex, "[Email Hidden by SEA]");
}

/**
 * Send an Expo push notification.
 * Returns true on success, false if the token was invalid (DeviceNotRegistered).
 */
async function sendExpoPush(
  pushToken: string,
  title: string,
  body: string,
  data: Record<string, unknown>,
  badge = 1
): Promise<boolean> {
  if (!pushToken || !pushToken.startsWith("ExponentPushToken[")) return false;

  try {
    const res = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        to: pushToken,
        title,
        body,
        data,
        sound: "default",
        priority: "high",
        channelId: "messages",
        badge,
        _contentAvailable: true,
      }),
    });

    if (!res.ok) {
      console.error("Expo push HTTP error:", res.status, await res.text());
      return false;
    }

    const json = (await res.json()) as {
      data?: { status?: string; message?: string; details?: { error?: string } };
    };

    const ticket = json.data;
    if (ticket?.status === "error") {
      const errorCode = ticket.details?.error;
      console.warn("Expo push ticket error:", errorCode, ticket.message);
      if (errorCode === "DeviceNotRegistered") {
        return false; // caller will clear the token
      }
    }

    return true;
  } catch (err) {
    console.error("Push send error:", err);
    return false;
  }
}

/**
 * Clear a stale push token from the database.
 * Called when Expo reports DeviceNotRegistered.
 */
async function clearPushToken(pushToken: string): Promise<void> {
  try {
    await db
      .update(usersTable)
      .set({ pushToken: null })
      .where(eq(usersTable.pushToken, pushToken));
    console.log("Cleared stale push token from database.");
  } catch (err) {
    console.error("Failed to clear stale push token:", err);
  }
}

router.get("/", async (req, res) => {
  try {
    const { sender, receiver } = req.query as { sender: string; receiver: string };
    if (!sender || !receiver) {
      return res.status(400).json({ error: "sender and receiver required" });
    }
    const messages = await db
      .select()
      .from(messagesTable)
      .where(
        and(
          isNull(messagesTable.deletedAt),
          or(
            and(eq(messagesTable.sender, sender), eq(messagesTable.receiver, receiver)),
            and(eq(messagesTable.sender, receiver), eq(messagesTable.receiver, sender))
          )
        )
      )
      .orderBy(asc(messagesTable.timestamp));
    return res.json(messages);
  } catch (err) {
    console.error("Get messages error:", err);
    return res.status(500).json({ error: "Failed to fetch messages" });
  }
});

router.post("/", async (req, res) => {
  try {
    const { sender, receiver, message, type, fileName, replyTo } = req.body;
    if (!sender || !receiver || !message || !type) {
      return res.status(400).json({ error: "All fields required" });
    }
    const finalMessage = type === "text" ? maskSensitiveData(message) : message;

    // Sanitize replyTo payload — only accept the small preview shape, never trust extra fields
    let safeReplyTo: { id: string; snippet: string; type: string; sender: string } | null = null;
    if (replyTo && typeof replyTo === "object") {
      const { id, snippet, type: rType, sender: rSender } = replyTo as Record<string, unknown>;
      if (id && snippet && rType && rSender) {
        safeReplyTo = {
          id: String(id),
          snippet: String(snippet).slice(0, 200),
          type: String(rType),
          sender: String(rSender),
        };
      }
    }

    const inserted = await db
      .insert(messagesTable)
      .values({
        sender,
        receiver,
        message: finalMessage,
        type,
        fileName: fileName || null,
        isSeen: false,
        replyTo: safeReplyTo,
      })
      .returning();
    const newMsg = inserted[0];

    // Look up sender name and receiver push token in one query
    let senderName = "New Message";
    let receiverPushToken: string | null = null;

    try {
      const senderIdNum = parseInt(sender, 10);
      const receiverIdNum = parseInt(receiver, 10);
      const users = await db
        .select({
          id: usersTable.id,
          displayName: usersTable.displayName,
          pushToken: usersTable.pushToken,
        })
        .from(usersTable)
        .where(inArray(usersTable.id, [senderIdNum, receiverIdNum]));

      for (const u of users) {
        if (u.id === senderIdNum) senderName = u.displayName;
        if (u.id === receiverIdNum) receiverPushToken = u.pushToken ?? null;
      }
    } catch (err) {
      console.error("User lookup error:", err);
    }

    // Emit real-time event via Socket.io (foreground delivery)
    const io = getSocket();
    if (io) {
      const payload = { ...newMsg, senderName };
      io.to(`user:${sender}`).emit("new_message", payload);
      io.to(`user:${receiver}`).emit("new_message", payload);
    }

    // Send Expo push notification (background / killed-app delivery)
    if (receiverPushToken) {
      let pushBody = "";
      if (type === "text")
        pushBody = finalMessage.length > 100 ? finalMessage.slice(0, 100) + "…" : finalMessage;
      else if (type === "image") pushBody = "📷 Sent a photo";
      else if (type === "pdf") pushBody = `📄 ${fileName || "Sent a document"}`;
      else if (type === "voice") pushBody = "🎤 Sent a voice note";

      // Count how many unread messages the receiver has so we can set the badge
      let badgeCount = 1;
      try {
        const unreadResult = await db
          .select({ total: count() })
          .from(messagesTable)
          .where(
            and(
              eq(messagesTable.receiver, receiver),
              eq(messagesTable.isSeen, false)
            )
          );
        badgeCount = unreadResult[0]?.total ?? 1;
      } catch {
        badgeCount = 1;
      }

      const tokenToSend = receiverPushToken;
      const success = await sendExpoPush(
        tokenToSend,
        senderName,
        pushBody,
        { userId: sender, userName: senderName },
        badgeCount
      );

      if (!success) {
        // Token is invalid — remove it so we don't keep sending to a dead endpoint
        await clearPushToken(tokenToSend);
      }
    }

    return res.status(201).json(newMsg);
  } catch (err) {
    console.error("Send message error:", err);
    return res.status(500).json({ error: "Failed to send message" });
  }
});

// Batch mark messages as seen — called by the receiver via REST (more reliable than socket alone)
router.post("/mark-seen", async (req, res) => {
  try {
    const { messageIds, viewerId } = req.body as { messageIds: number[]; viewerId: string };
    if (!Array.isArray(messageIds) || messageIds.length === 0 || !viewerId) {
      return res.status(400).json({ error: "messageIds and viewerId required" });
    }

    const updated = await db
      .update(messagesTable)
      .set({ isSeen: true })
      .where(
        and(
          inArray(messagesTable.id, messageIds),
          eq(messagesTable.receiver, viewerId),
          eq(messagesTable.isSeen, false)
        )
      )
      .returning({ id: messagesTable.id, sender: messagesTable.sender, receiver: messagesTable.receiver });

    if (updated.length === 0) return res.json({ updated: 0 });

    // Group by sender and notify each via socket
    const bySender: Record<string, number[]> = {};
    for (const msg of updated) {
      if (!bySender[msg.sender]) bySender[msg.sender] = [];
      bySender[msg.sender].push(msg.id);
    }
    const io = getSocket();
    for (const [sender, ids] of Object.entries(bySender)) {
      io?.to(`user:${sender}`).emit("messages_seen", { ids, viewerId });
    }

    return res.json({ updated: updated.length });
  } catch (err) {
    console.error("Mark seen error:", err);
    return res.status(500).json({ error: "Failed to mark messages as seen" });
  }
});

// Edit a message (sender only). Body: { sender, message }
router.patch("/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid message id" });
    const { sender, message } = req.body as { sender: string; message: string };
    if (!sender || typeof message !== "string") {
      return res.status(400).json({ error: "sender and message required" });
    }
    const existing = await db.select().from(messagesTable).where(eq(messagesTable.id, id));
    if (!existing[0]) return res.status(404).json({ error: "Message not found" });
    if (String(existing[0].sender) !== String(sender)) {
      return res.status(403).json({ error: "Only sender can edit" });
    }
    if (existing[0].type !== "text") {
      return res.status(400).json({ error: "Only text messages can be edited" });
    }
    const finalMessage = maskSensitiveData(message);
    const updated = await db
      .update(messagesTable)
      .set({ message: finalMessage, editedAt: new Date() })
      .where(eq(messagesTable.id, id))
      .returning();
    const msg = updated[0];
    const io = getSocket();
    if (io) {
      io.to(`user:${msg.sender}`).emit("message_edited", msg);
      io.to(`user:${msg.receiver}`).emit("message_edited", msg);
    }
    return res.json(msg);
  } catch (err) {
    console.error("Edit message error:", err);
    return res.status(500).json({ error: "Failed to edit message" });
  }
});

// Soft-delete a message for everyone (sender only). Sets deletedAt.
router.delete("/:id", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid message id" });
    const { sender } = req.query as { sender?: string };
    if (!sender) return res.status(400).json({ error: "sender required" });
    const existing = await db.select().from(messagesTable).where(eq(messagesTable.id, id));
    if (!existing[0]) return res.status(404).json({ error: "Message not found" });
    if (String(existing[0].sender) !== String(sender)) {
      return res.status(403).json({ error: "Only sender can delete" });
    }
    const updated = await db
      .update(messagesTable)
      .set({ deletedAt: new Date() })
      .where(eq(messagesTable.id, id))
      .returning();
    const msg = updated[0];
    const io = getSocket();
    if (io) {
      const payload = { id: msg.id, sender: msg.sender, receiver: msg.receiver };
      io.to(`user:${msg.sender}`).emit("message_deleted", payload);
      io.to(`user:${msg.receiver}`).emit("message_deleted", payload);
    }
    return res.json({ success: true });
  } catch (err) {
    console.error("Delete message error:", err);
    return res.status(500).json({ error: "Failed to delete message" });
  }
});

router.patch("/:id/seen", async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid message id" });

    const updated = await db
      .update(messagesTable)
      .set({ isSeen: true })
      .where(eq(messagesTable.id, id))
      .returning();

    if (!updated[0]) return res.status(404).json({ error: "Message not found" });

    const msg = updated[0];
    const io = getSocket();
    if (io) {
      io.to(`user:${msg.sender}`).emit("messages_seen", { ids: [msg.id], viewerId: msg.receiver });
    }

    return res.json(msg);
  } catch (err) {
    console.error("Mark seen error:", err);
    return res.status(500).json({ error: "Failed to mark message as seen" });
  }
});

export default router;
