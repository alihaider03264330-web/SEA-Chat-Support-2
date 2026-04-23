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
  // No fileSize limit — users can send PDFs / videos of any size.
  // Multer streams to disk, so memory usage stays flat regardless of size.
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

// ─── File serving with Range support for fast streaming & resumable downloads ───
router.get("/files/:filename", (req, res) => {
  const filePath = path.join(uploadDir, req.params.filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: "File not found" });
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(req.params.filename).toLowerCase();

  const mimeMap: Record<string, string> = {
    ".mp4": "video/mp4", ".mov": "video/quicktime", ".avi": "video/x-msvideo",
    ".mkv": "video/x-matroska", ".3gp": "video/3gpp", ".wmv": "video/x-ms-wmv",
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
    ".gif": "image/gif", ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".mp3": "audio/mpeg", ".aac": "audio/aac", ".m4a": "audio/m4a",
    ".webm": "audio/webm", ".ogg": "audio/ogg", ".wav": "audio/wav", ".caf": "audio/x-caf",
  };
  const contentType = mimeMap[ext] ?? "application/octet-stream";

  if (req.query.download === "1") {
    const displayName = (req.query.name as string) || req.params.filename;
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(displayName)}"`);
  }

  const rangeHeader = req.headers.range;

  if (rangeHeader) {
    // Parse Range: bytes=start-end
    const parts = rangeHeader.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
    const chunkSize = end - start + 1;

    res.writeHead(206, {
      "Content-Range": `bytes ${start}-${end}/${fileSize}`,
      "Accept-Ranges": "bytes",
      "Content-Length": chunkSize,
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400",
    });

    const stream = fs.createReadStream(filePath, { start, end });
    stream.pipe(res);
    stream.on("error", () => res.end());
  } else {
    res.writeHead(200, {
      "Content-Length": fileSize,
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=86400",
    });
    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
    stream.on("error", () => res.end());
  }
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

      // Stream-assemble chunks — avoids loading entire file into memory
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

      // Clean up chunk directory asynchronously
      fs.promises.rm(chunkDir, { recursive: true, force: true }).catch(() => {});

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

// Delete leftover chunk directories older than 24 hours (cleanup)
setInterval(async () => {
  try {
    const dirs = await fs.promises.readdir(chunksBaseDir);
    const now = Date.now();
    for (const dir of dirs) {
      const p = path.join(chunksBaseDir, dir);
      const stat = await fs.promises.stat(p).catch(() => null);
      if (stat && now - stat.mtimeMs > 24 * 60 * 60 * 1000) {
        fs.promises.rm(p, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {}
}, 60 * 60 * 1000);

export default router;
