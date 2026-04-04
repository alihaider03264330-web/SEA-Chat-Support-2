import { Router } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";

const router = Router();

const uploadDir = path.join(process.cwd(), "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      ".jpg", ".jpeg", ".png", ".gif", ".webp",
      ".pdf",
      ".aac", ".mp3", ".webm", ".ogg", ".m4a", ".wav", ".caf",
      ".mp4", ".mov", ".avi", ".mkv", ".3gp", ".wmv",
      ".json",
    ];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("File type not allowed"));
    }
  },
});

router.post("/upload", upload.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "No file uploaded" });
  }
  const type = req.body.type as string;
  const url = `/api/media/files/${req.file.filename}`;
  const fileName = req.file.originalname;
  return res.json({ url, type, fileName });
});

router.get("/files/:filename", (req, res) => {
  const filePath = path.join(uploadDir, req.params.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: "File not found" });
  }
  if (req.query.download === "1") {
    const displayName = (req.query.name as string) || req.params.filename;
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(displayName)}"`);
  }
  return res.sendFile(filePath);
});

export default router;
