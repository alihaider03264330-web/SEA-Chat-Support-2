import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const userContactsTable = pgTable("user_contacts", {
  id: serial("id").primaryKey(),
  username: text("username").notNull(),
  contactUsername: text("contact_username").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type UserContact = typeof userContactsTable.$inferSelect;
