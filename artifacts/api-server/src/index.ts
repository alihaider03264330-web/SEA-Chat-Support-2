import { createServer } from "http";
import app from "./app";
import { initSocket, getSocket } from "./socket";
import { logger } from "./lib/logger";
import { db } from "@workspace/db";
import { messagesTable } from "@workspace/db/schema";
import { lt } from "drizzle-orm";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const httpServer = createServer(app);
httpServer.timeout = 60 * 60 * 1000;
httpServer.keepAliveTimeout = 65 * 1000;
initSocket(httpServer);

httpServer.listen(port, () => {
  logger.info({ port }, "Server listening");
});

const EXPIRY_MS = 72 * 60 * 60 * 1000;

async function runAutoExpiry() {
  try {
    const cutoff = new Date(Date.now() - EXPIRY_MS);
    const expired = await db
      .delete(messagesTable)
      .where(lt(messagesTable.timestamp, cutoff))
      .returning();
    if (expired.length > 0) {
      logger.info({ count: expired.length }, "Auto-expired messages older than 72h");
      const io = getSocket();
      if (io) {
        for (const msg of expired) {
          const payload = { id: msg.id, sender: msg.sender, receiver: msg.receiver };
          io.to(`user:${msg.sender}`).emit("message_deleted", payload);
          io.to(`user:${msg.receiver}`).emit("message_deleted", payload);
        }
      }
    }
  } catch (err) {
    logger.error({ err }, "Auto-expiry scheduler error");
  }
}

setTimeout(runAutoExpiry, 30_000);
setInterval(runAutoExpiry, 60 * 60 * 1000);
