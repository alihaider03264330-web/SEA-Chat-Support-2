import { Router } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";

const router = Router();

router.get("/", async (_req, res) => {
  const users = await db
    .select({
      id: usersTable.id,
      username: usersTable.username,
      displayName: usersTable.displayName,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable);
  return res.json(users);
});

export default router;
