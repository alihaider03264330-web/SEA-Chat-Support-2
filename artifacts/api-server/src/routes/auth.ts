import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import crypto from "crypto";

const router = Router();

function hashPassword(password: string): string {
  return crypto.createHash("sha256").update(password + "sea_salt_2024").digest("hex");
}

function generateToken(username: string): string {
  return Buffer.from(`${username}:${Date.now()}`).toString("base64");
}

router.post("/login", async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password required" });
    }
    const users = await db.select().from(usersTable).where(eq(usersTable.username, username));
    const user = users[0];
    if (!user) {
      return res.status(401).json({ error: "Invalid username or password" });
    }
    const hash = hashPassword(password);
    if (hash !== user.passwordHash) {
      return res.status(401).json({ error: "Invalid username or password" });
    }
    return res.json({
      token: generateToken(username),
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ error: "Server error during login" });
  }
});

router.post("/register", async (req, res) => {
  try {
    const { username, displayName, password } = req.body;
    if (!username || !displayName || !password) {
      return res.status(400).json({ error: "All fields required" });
    }
    const existing = await db.select().from(usersTable).where(eq(usersTable.username, username));
    if (existing.length > 0) {
      return res.status(400).json({ error: "Username already taken" });
    }
    const passwordHash = hashPassword(password);
    const inserted = await db
      .insert(usersTable)
      .values({ username, displayName, passwordHash })
      .returning();
    const user = inserted[0];
    return res.status(201).json({
      token: generateToken(username),
      user: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  } catch (err) {
    console.error("Register error:", err);
    return res.status(500).json({ error: "Server error during registration" });
  }
});

export default router;
