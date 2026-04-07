import { Router } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { promisify } from "util";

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

const chunksBaseDir = path.join(uploadDir, "chunks");
if (!fs.existsSync(chunksBaseDir)) {
  fs.mkdirSync(chunksBaseDir, { recursive: true });
}

router.post("/upload/chunk", async (req, res) => {
  try {
    const { uploadId, chunkIndex, totalChunks, chunk, fileName, fileType } = req.body as {
      uploadId: string;
      chunkIndex: number;
      totalChunks: number;
      chunk: string;
      fileName: string;
      fileType: string;
    };

    if (!uploadId || chunkIndex === undefined || !totalChunks || !chunk) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const chunkDir = path.join(chunksBaseDir, String(uploadId));
    await fs.promises.mkdir(chunkDir, { recursive: true });

    const chunkPath = path.join(chunkDir, `chunk_${String(chunkIndex).padStart(6, "0")}`);
    const buffer = Buffer.from(chunk, "base64");
    await fs.promises.writeFile(chunkPath, buffer);

    const files = await fs.promises.readdir(chunkDir);
    const receivedChunks = files.filter((f) => f.startsWith("chunk_")).length;

    if (receivedChunks >= Number(totalChunks)) {
      const ext = path.extname(fileName || ".bin");
      const finalName = `${Date.now()}${ext}`;
      const finalPath = path.join(uploadDir, finalName);

      const writeStream = fs.createWriteStream(finalPath);
      for (let i = 0; i < Number(totalChunks); i++) {
        const cp = path.join(chunkDir, `chunk_${String(i).padStart(6, "0")}`);
        const data = await fs.promises.readFile(cp);
        await promisify(writeStream.write.bind(writeStream))(data);
      }
      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on("error", reject);
      });

      await fs.promises.rm(chunkDir, { recursive: true, force: true }).catch(() => {});

      return res.json({
        done: true,
        url: `/api/media/files/${finalName}`,
        fileName: fileName || finalName,
      });
    }

    return res.json({ done: false, chunksReceived: receivedChunks });
  } catch (err) {
    console.error("Chunk upload error:", err);
    return res.status(500).json({ error: "Failed to process chunk" });
  }
});

router.get("/upload/chunk-status/:uploadId", async (req, res) => {
  try {
    const chunkDir = path.join(chunksBaseDir, req.params.uploadId);
    if (!fs.existsSync(chunkDir)) {
      return res.json({ uploadedChunks: [] });
    }
    const files = await fs.promises.readdir(chunkDir);
    const uploadedChunks = files
      .filter((f) => f.startsWith("chunk_"))
      .map((f) => parseInt(f.replace("chunk_", ""), 10));
    return res.json({ uploadedChunks });
  } catch {
    return res.json({ uploadedChunks: [] });
  }
});

export default router;
