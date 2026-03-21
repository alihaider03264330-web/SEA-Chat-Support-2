import { Router } from "express";
import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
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
    const { sender, receiver, message, type } = req.body;
    if (!sender || !receiver || !message || !type) {
      return res.status(400).json({ error: "All fields required" });
    }
    const finalMessage = type === "text" ? maskSensitiveData(message) : message;
    const inserted = await db
      .insert(messagesTable)
      .values({ sender, receiver, message: finalMessage, type })
      .returning();
    const newMsg = inserted[0];

    const io = getSocket();
    if (io) {
      io.to(`user:${sender}`).emit("new_message", newMsg);
      io.to(`user:${receiver}`).emit("new_message", newMsg);
    }

    return res.status(201).json(newMsg);
  } catch (err) {
    console.error("Send message error:", err);
    return res.status(500).json({ error: "Failed to send message" });
  }
});

export default router;
