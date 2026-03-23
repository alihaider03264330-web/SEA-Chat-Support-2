import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable, userContactsTable } from "@workspace/db/schema";
import { eq, inArray } from "drizzle-orm";

const router = Router();

router.get("/", async (req, res) => {
  try {
    const { forUser } = req.query as { forUser?: string };

    if (forUser) {
      const contacts = await db
        .select()
        .from(userContactsTable)
        .where(eq(userContactsTable.username, forUser));

      if (contacts.length === 0) {
        return res.json([]);
      }

      const contactUsernames = contacts.map((c) => c.contactUsername);
      const users = await db
        .select({
          id: usersTable.id,
          username: usersTable.username,
          displayName: usersTable.displayName,
          role: usersTable.role,
          createdAt: usersTable.createdAt,
        })
        .from(usersTable)
        .where(inArray(usersTable.username, contactUsernames));
      return res.json(users);
    }

    const users = await db
      .select({
        id: usersTable.id,
        username: usersTable.username,
        displayName: usersTable.displayName,
        role: usersTable.role,
        createdAt: usersTable.createdAt,
      })
      .from(usersTable);
    return res.json(users);
  } catch (err) {
    console.error("Get users error:", err);
    return res.status(500).json({ error: "Failed to fetch users" });
  }
});

// Register or update Expo push token for a user
router.post("/push-token", async (req, res) => {
  try {
    const { userId, pushToken } = req.body as { userId: number; pushToken: string };
    if (!userId || !pushToken) {
      return res.status(400).json({ error: "userId and pushToken required" });
    }
    await db
      .update(usersTable)
      .set({ pushToken })
      .where(eq(usersTable.id, userId));
    return res.json({ ok: true });
  } catch (err) {
    console.error("Push token error:", err);
    return res.status(500).json({ error: "Failed to save push token" });
  }
});

export default router;
