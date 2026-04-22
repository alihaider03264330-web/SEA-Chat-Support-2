import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, messagesTable, userContactsTable } from "@workspace/db/schema";
import { eq, and, or, desc, inArray } from "drizzle-orm";
import crypto from "crypto";
import { adminAuth, verifyAdminLogin } from "../middleware/adminAuth";
import { getSocket } from "../socket";

const router = Router();

function hashPassword(password: string): string {
  return crypto.createHash("sha256").update(password + "sea_salt_2024").digest("hex");
}

router.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password required" });
    }
    if (!(await verifyAdminLogin(username, password))) {
      return res.status(401).json({ error: "Invalid admin credentials" });
    }
    const token = Buffer.from(`${username}:${password}`).toString("base64");
    return res.json({ token, username });
  } catch (err) {
    console.error("Admin login error:", err);
    return res.status(500).json({ error: "Server error during admin login" });
  }
});

router.get("/users", adminAuth, async (_req, res) => {
  try {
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
  } catch (err) {
    console.error("Get users error:", err);
    return res.status(500).json({ error: "Failed to fetch users" });
  }
});

router.post("/users", adminAuth, async (req, res) => {
  try {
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
  } catch (err) {
    console.error("Create user error:", err);
    return res.status(500).json({ error: "Failed to create user" });
  }
});

router.patch("/users/:id", adminAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid user id" });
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
  } catch (err) {
    console.error("Update user error:", err);
    return res.status(500).json({ error: "Failed to update user" });
  }
});

const FIREBASE_DB_URL = "https://sea-chat-support-default-rtdb.firebaseio.com";

function getChatId(id1: string, id2: string): string {
  const a = Number(id1);
  const b = Number(id2);
  return isNaN(a) || isNaN(b)
    ? [id1, id2].sort().join("_")
    : `${Math.min(a, b)}_${Math.max(a, b)}`;
}

async function deleteFirebasePath(path: string): Promise<void> {
  try {
    await fetch(`${FIREBASE_DB_URL}${path}.json`, { method: "DELETE" });
  } catch (err) {
    console.error(`Firebase delete ${path} failed:`, err);
  }
}

router.delete("/users/:id", adminAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid user id" });

    const target = await db.select().from(usersTable).where(eq(usersTable.id, id));
    if (target.length === 0) {
      return res.status(404).json({ error: "User not found" });
    }
    const userIdStr = String(id);
    const username = target[0].username;

    const contactRows = await db
      .select()
      .from(userContactsTable)
      .where(or(eq(userContactsTable.username, username), eq(userContactsTable.contactUsername, username)));
    const otherUsernames = new Set<string>();
    for (const c of contactRows) {
      if (c.username !== username) otherUsernames.add(c.username);
      if (c.contactUsername !== username) otherUsernames.add(c.contactUsername);
    }

    const otherIdRows = otherUsernames.size
      ? await db
          .select({ id: usersTable.id })
          .from(usersTable)
          .where(inArray(usersTable.username, Array.from(otherUsernames)))
      : [];

    await db
      .delete(userContactsTable)
      .where(or(eq(userContactsTable.username, username), eq(userContactsTable.contactUsername, username)));

    await db
      .delete(messagesTable)
      .where(or(eq(messagesTable.sender, username), eq(messagesTable.receiver, username)));

    await db.delete(usersTable).where(eq(usersTable.id, id));

    const fbDeletes: Promise<void>[] = [deleteFirebasePath(`/presence/${userIdStr}`)];
    for (const row of otherIdRows) {
      fbDeletes.push(deleteFirebasePath(`/chats/${getChatId(userIdStr, String(row.id))}`));
    }
    await Promise.all(fbDeletes);

    const io = getSocket();
    if (io) {
      io.emit("user_deleted", { id, username });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error("Delete user error:", err);
    return res.status(500).json({ error: "Failed to delete user" });
  }
});

router.get("/messages", adminAuth, async (req, res) => {
  try {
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
  } catch (err) {
    console.error("Get messages error:", err);
    return res.status(500).json({ error: "Failed to fetch messages" });
  }
});

router.delete("/messages/:id", adminAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid message id" });
    const deleted = await db.delete(messagesTable).where(eq(messagesTable.id, id)).returning();
    if (deleted.length === 0) {
      return res.status(404).json({ error: "Message not found" });
    }
    const msg = deleted[0];
    const io = getSocket();
    if (io) {
      const payload = { id, sender: msg.sender, receiver: msg.receiver };
      io.to(`user:${msg.sender}`).emit("message_deleted", payload);
      io.to(`user:${msg.receiver}`).emit("message_deleted", payload);
    }
    return res.json({ success: true });
  } catch (err) {
    console.error("Delete message error:", err);
    return res.status(500).json({ error: "Failed to delete message" });
  }
});

router.delete("/conversations", adminAuth, async (req, res) => {
  try {
    const { user1, user2 } = req.query as { user1?: string; user2?: string };
    if (!user1 || !user2) return res.status(400).json({ error: "user1 and user2 required" });
    await db.delete(messagesTable).where(
      or(
        and(eq(messagesTable.sender, user1), eq(messagesTable.receiver, user2)),
        and(eq(messagesTable.sender, user2), eq(messagesTable.receiver, user1))
      )
    );
    const io = getSocket();
    if (io) {
      io.to(`user:${user1}`).emit("conversation_cleared", { user1, user2 });
      io.to(`user:${user2}`).emit("conversation_cleared", { user1, user2 });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error("Delete conversation error:", err);
    return res.status(500).json({ error: "Failed to delete conversation" });
  }
});

router.get("/contacts", adminAuth, async (_req, res) => {
  try {
    const contacts = await db.select().from(userContactsTable);
    return res.json(contacts);
  } catch (err) {
    console.error("Get contacts error:", err);
    return res.status(500).json({ error: "Failed to fetch contacts" });
  }
});

router.post("/contacts", adminAuth, async (req, res) => {
  try {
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
  } catch (err) {
    console.error("Create contact error:", err);
    return res.status(500).json({ error: "Failed to assign contact" });
  }
});

router.delete("/contacts/:id", adminAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: "Invalid contact id" });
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
  } catch (err) {
    console.error("Delete contact error:", err);
    return res.status(500).json({ error: "Failed to remove contact" });
  }
});

router.get("/conversations", adminAuth, async (_req, res) => {
  try {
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
  } catch (err) {
    console.error("Get conversations error:", err);
    return res.status(500).json({ error: "Failed to fetch conversations" });
  }
});

export default router;
