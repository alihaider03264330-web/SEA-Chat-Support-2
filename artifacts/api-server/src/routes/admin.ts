import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, messagesTable, userContactsTable } from "@workspace/db/schema";
import { eq, and, or, desc } from "drizzle-orm";
import crypto from "crypto";
import { adminAuth, verifyAdminLogin } from "../middleware/adminAuth";

const router = Router();

function hashPassword(password: string): string {
  return crypto.createHash("sha256").update(password + "sea_salt_2024").digest("hex");
}

router.post("/login", async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: "Username and password required" });
  }
  if (!verifyAdminLogin(username, password)) {
    return res.status(401).json({ error: "Invalid admin credentials" });
  }
  const token = Buffer.from(`${username}:${password}`).toString("base64");
  return res.json({ token, username });
});

router.get("/users", adminAuth, async (_req, res) => {
  const users = await db
    .select({
      id: usersTable.id,
      username: usersTable.username,
      displayName: usersTable.displayName,
      role: usersTable.role,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .orderBy(usersTable.createdAt);
  return res.json(users);
});

router.post("/users", adminAuth, async (req, res) => {
  const { username, displayName, password, role } = req.body;
  if (!username || !displayName || !password || !role) {
    return res.status(400).json({ error: "All fields required" });
  }
  const existing = await db.select().from(usersTable).where(eq(usersTable.username, username));
  if (existing.length > 0) {
    return res.status(400).json({ error: "Username already taken" });
  }
  const passwordHash = hashPassword(password);
  const inserted = await db
    .insert(usersTable)
    .values({ username, displayName, passwordHash, role })
    .returning();
  const user = inserted[0];
  return res.status(201).json({
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt,
  });
});

router.patch("/users/:id", adminAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  const { displayName, role, password } = req.body;
  const updates: Record<string, string> = {};
  if (displayName) updates.displayName = displayName;
  if (role) updates.role = role;
  if (password) updates.passwordHash = hashPassword(password);
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: "Nothing to update" });
  }
  const updated = await db
    .update(usersTable)
    .set(updates)
    .where(eq(usersTable.id, id))
    .returning();
  if (updated.length === 0) {
    return res.status(404).json({ error: "User not found" });
  }
  return res.json(updated[0]);
});

router.delete("/users/:id", adminAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  const deleted = await db.delete(usersTable).where(eq(usersTable.id, id)).returning();
  if (deleted.length === 0) {
    return res.status(404).json({ error: "User not found" });
  }
  return res.json({ success: true });
});

router.get("/messages", adminAuth, async (req, res) => {
  const { user1, user2 } = req.query as { user1?: string; user2?: string };
  let query = db.select().from(messagesTable).$dynamic();
  if (user1 && user2) {
    query = query.where(
      or(
        and(eq(messagesTable.sender, user1), eq(messagesTable.receiver, user2)),
        and(eq(messagesTable.sender, user2), eq(messagesTable.receiver, user1))
      )
    );
  } else if (user1) {
    query = query.where(
      or(eq(messagesTable.sender, user1), eq(messagesTable.receiver, user1))
    );
  }
  const messages = await query.orderBy(desc(messagesTable.timestamp)).limit(500);
  return res.json(messages);
});

router.delete("/messages/:id", adminAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  const deleted = await db.delete(messagesTable).where(eq(messagesTable.id, id)).returning();
  if (deleted.length === 0) {
    return res.status(404).json({ error: "Message not found" });
  }
  return res.json({ success: true });
});

router.get("/contacts", adminAuth, async (_req, res) => {
  const contacts = await db.select().from(userContactsTable);
  return res.json(contacts);
});

router.post("/contacts", adminAuth, async (req, res) => {
  const { username, contactUsername } = req.body;
  if (!username || !contactUsername) {
    return res.status(400).json({ error: "username and contactUsername required" });
  }
  const existing = await db
    .select()
    .from(userContactsTable)
    .where(and(eq(userContactsTable.username, username), eq(userContactsTable.contactUsername, contactUsername)));
  if (existing.length > 0) {
    return res.status(400).json({ error: "Contact already assigned" });
  }
  const inserted = await db
    .insert(userContactsTable)
    .values({ username, contactUsername })
    .returning();
  try {
    await db.insert(userContactsTable).values({ username: contactUsername, contactUsername: username });
  } catch {
  }
  return res.status(201).json(inserted[0]);
});

router.delete("/contacts/:id", adminAuth, async (req, res) => {
  const id = parseInt(req.params.id);
  const contact = await db.select().from(userContactsTable).where(eq(userContactsTable.id, id));
  if (contact.length === 0) {
    return res.status(404).json({ error: "Contact not found" });
  }
  await db.delete(userContactsTable).where(eq(userContactsTable.id, id));
  await db
    .delete(userContactsTable)
    .where(
      and(
        eq(userContactsTable.username, contact[0].contactUsername),
        eq(userContactsTable.contactUsername, contact[0].username)
      )
    );
  return res.json({ success: true });
});

router.get("/conversations", adminAuth, async (_req, res) => {
  const messages = await db.select().from(messagesTable).orderBy(desc(messagesTable.timestamp)).limit(1000);
  const convMap = new Map<string, { user1: string; user2: string; lastMessage: string; lastTime: Date; count: number }>();
  for (const msg of messages) {
    const key = [msg.sender, msg.receiver].sort().join("|");
    if (!convMap.has(key)) {
      const [u1, u2] = key.split("|");
      convMap.set(key, { user1: u1, user2: u2, lastMessage: msg.message, lastTime: msg.timestamp, count: 1 });
    } else {
      convMap.get(key)!.count++;
    }
  }
  return res.json(Array.from(convMap.values()).sort((a, b) => b.lastTime.getTime() - a.lastTime.getTime()));
});

export default router;
