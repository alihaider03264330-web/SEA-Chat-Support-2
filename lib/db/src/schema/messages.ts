import { boolean, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const messagesTable = pgTable("messages", {
  id: serial("id").primaryKey(),
  sender: text("sender").notNull(),
  receiver: text("receiver").notNull(),
  message: text("message").notNull(),
  type: text("type").notNull().default("text"),
  fileName: text("file_name"),
  isSeen: boolean("is_seen").default(false).notNull(),
  timestamp: timestamp("timestamp").defaultNow().notNull(),
  editedAt: timestamp("edited_at"),
  deletedAt: timestamp("deleted_at"),
  replyTo: jsonb("reply_to").$type<{
    id: string;
    snippet: string;
    type: string;
    sender: string;
  } | null>(),
});

export const insertMessageSchema = createInsertSchema(messagesTable).omit({ id: true, timestamp: true });
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Message = typeof messagesTable.$inferSelect;
