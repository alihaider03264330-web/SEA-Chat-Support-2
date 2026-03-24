import { Server } from "socket.io";
import type { Server as HttpServer } from "http";
import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { logger } from "./lib/logger";

let io: Server | null = null;

// Track online users: userId → count of active socket connections.
// Multiple tabs or reconnects can create more than one socket per user.
const onlineUsers = new Map<string, number>();

export function isUserOnline(userId: string): boolean {
  return (onlineUsers.get(userId) ?? 0) > 0;
}

export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    path: "/api/socket.io",
    cors: { origin: "*", methods: ["GET", "POST"] },
    transports: ["websocket", "polling"],
  });

  io.on("connection", (socket) => {
    logger.info({ socketId: socket.id }, "Socket connected");

    let joinedUserId: string | null = null;

    socket.on("join", (userId: string) => {
      joinedUserId = userId;
      socket.join(`user:${userId}`);

      const prev = onlineUsers.get(userId) ?? 0;
      onlineUsers.set(userId, prev + 1);

      logger.info({ socketId: socket.id, userId, onlineCount: prev + 1 }, "Socket joined room");
    });

    // Mark a batch of messages as seen and notify the sender(s)
    socket.on("mark_seen", async (payload: { messageIds: number[]; viewerId: string }) => {
      try {
        const { messageIds, viewerId } = payload;
        if (!Array.isArray(messageIds) || messageIds.length === 0) return;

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

        const bySender: Record<string, number[]> = {};
        for (const msg of updated) {
          if (!bySender[msg.sender]) bySender[msg.sender] = [];
          bySender[msg.sender].push(msg.id);
        }
        for (const [sender, ids] of Object.entries(bySender)) {
          io?.to(`user:${sender}`).emit("messages_seen", { ids, viewerId });
        }
      } catch (err) {
        logger.error({ err }, "mark_seen error");
      }
    });

    socket.on("disconnect", () => {
      if (joinedUserId) {
        const current = onlineUsers.get(joinedUserId) ?? 1;
        const next = current - 1;
        if (next <= 0) {
          onlineUsers.delete(joinedUserId);
        } else {
          onlineUsers.set(joinedUserId, next);
        }
        logger.info({ socketId: socket.id, userId: joinedUserId, onlineCount: Math.max(0, next) }, "Socket left room");
      } else {
        logger.info({ socketId: socket.id }, "Socket disconnected");
      }
    });
  });

  return io;
}

export function getSocket(): Server | null {
  return io;
}
