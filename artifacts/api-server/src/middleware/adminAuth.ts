import type { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "seachat_admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "SEAchat@admin786";

function hashPassword(password: string): string {
  return crypto.createHash("sha256").update(password + "sea_salt_2024").digest("hex");
}

export async function verifyAdminLogin(username: string, password: string): Promise<boolean> {
  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    return true;
  }
  try {
    const users = await db.select().from(usersTable).where(eq(usersTable.username, username));
    const user = users[0];
    if (user && user.role === "admin" && user.passwordHash === hashPassword(password)) {
      return true;
    }
  } catch (err) {
    console.error("verifyAdminLogin DB error:", err);
  }
  return false;
}

export async function adminAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Basic ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const base64 = authHeader.replace("Basic ", "");
  const decoded = Buffer.from(base64, "base64").toString("utf-8");
  const [username, ...rest] = decoded.split(":");
  const password = rest.join(":");
  if (await verifyAdminLogin(username, password)) {
    return next();
  }
  return res.status(401).json({ error: "Invalid admin credentials" });
}
