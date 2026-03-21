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

export default router;
