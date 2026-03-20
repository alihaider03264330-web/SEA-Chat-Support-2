import type { Request, Response, NextFunction } from "express";

const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "seachat_admin";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "SEAchat@admin786";

export function adminAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Basic ")) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  const base64 = authHeader.replace("Basic ", "");
  const decoded = Buffer.from(base64, "base64").toString("utf-8");
  const [username, ...rest] = decoded.split(":");
  const password = rest.join(":");
  if (username === ADMIN_USERNAME && password === ADMIN_PASSWORD) {
    return next();
  }
  return res.status(401).json({ error: "Invalid admin credentials" });
}

export function verifyAdminLogin(username: string, password: string): boolean {
  return username === ADMIN_USERNAME && password === ADMIN_PASSWORD;
}
