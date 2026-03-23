import { Router } from "express";
import { db } from "@workspace/db";
import { messagesTable, usersTable } from "@workspace/db/schema";
import { and, or, eq, asc } from "drizzle-orm";
import { getSocket } from "../socket";

const router = Router();

function maskSensitiveData(text: string): string {
  const phoneRegex = /(?:\+92|0|92)[0-9]{10,11}|\b\d{10,11}\b/g;
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,4}/g;
  return text
    .replace(phoneRegex, "[Number Hidden by SEA]")
    .replace(emailRegex, "[Email Hidden by SEA]");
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
        or(
          and(eq(messagesTable.sender, sender), eq(messagesTable.receiver, receiver)),
          and(eq(messagesTable.sender, receiver), eq(messagesTable.receiver, sender))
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
    const { sender, receiver, message, type, fileName } = req.body;
    if (!sender || !receiver || !message || !type) {
      return res.status(400).json({ error: "All fields required" });
    }
    const finalMessage = type === "text" ? maskSensitiveData(message) : message;

    const inserted = await db
      .insert(messagesTable)
      .values({
        sender,
        receiver,
        message: finalMessage,
        type,
        fileName: fileName ?? null,
        isSeen: false,
      })
      .returning();
    const newMsg = inserted[0];

    // Look up sender's display name for notifications
    let senderName = "Someone";
    try {
      const senderUser = await db
        .select({ displayName: usersTable.displayName })
        .from(usersTable)
        .where(eq(usersTable.id, parseInt(sender, 10)))
        .limit(1);
      if (senderUser[0]) senderName = senderUser[0].displayName;
    } catch {}

    const io = getSocket();
    if (io) {
      const payload = { ...newMsg, senderName };
      io.to(`user:${sender}`).emit("new_message", payload);
      io.to(`user:${receiver}`).emit("new_message", payload);
    }

    return res.status(201).json(newMsg);
  } catch (err) {
    console.error("Send message error:", err);
    return res.status(500).json({ error: "Failed to send message" });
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
      io.to(`user:${msg.sender}`).emit("message_seen", { id: msg.id, sender: msg.sender, receiver: msg.receiver });
    }

    return res.json(msg);
  } catch (err) {
    console.error("Mark seen error:", err);
    return res.status(500).json({ error: "Failed to mark message as seen" });
  }
});

export default router;
