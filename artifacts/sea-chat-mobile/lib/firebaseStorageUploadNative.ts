import * as FileSystem from "expo-file-system/legacy";
import { firebaseAuth } from "./firebase";
import type { UploadProgress } from "./uploadQueue";

export interface FirebaseUploadResult {
  url: string;
  fileName: string;
  storagePath: string;
}

// Firebase shows the bucket in its console as "sea-chat-support.firebasestorage.app",
// but the underlying GCS bucket — and the only name the REST upload endpoint
// (`firebasestorage.googleapis.com/v0/b/<bucket>/o`) accepts — is the legacy
// `<project-id>.appspot.com` form. Using `.firebasestorage.app` in the upload
// URL returns "Firebase Storage 404: Not Found".
const BUCKET = "sea-chat-support.appspot.com";

// Fallback bucket in case the project was provisioned only with the new name.
// We retry the upload with this if the first attempt 404s.
const BUCKET_FALLBACK = "sea-chat-support.firebasestorage.app";

const FOLDER_BY_TYPE: Record<string, string> = {
  pdf: "pdfs",
  image: "images",
  video: "videos",
  voice: "voice",
};

function buildStoragePath(uploadId: string, fileType: string, fileName: string): string {
  const folder = FOLDER_BY_TYPE[fileType] || "files";
  const safeName = fileName.replace(/[\\/]/g, "_").replace(/\s+/g, "_");
  return `chat/${folder}/${uploadId}_${safeName}`;
}

/**
 * Stream a local file directly to Firebase Storage's REST upload endpoint
 * using expo-file-system's NATIVE upload task.
 *
 * Why this is dramatically faster than `uploadBytesResumable` + `fetch(uri).blob()`:
 *  - The file is streamed from disk by native code — never loaded into the
 *    JavaScript heap. A 100 MB PDF uses ~0 MB of JS memory instead of 100+ MB.
 *  - Single HTTP POST in BINARY mode (no multipart, no base64, no chunking).
 *  - Native progress callbacks at ~100 ms intervals.
 *  - Survives JS thread pauses (native upload keeps going).
 *
 * Auth: uses the signed-in Firebase user's idToken so existing Storage rules
 * (`request.auth != null`) continue to work.
 */
export async function uploadToFirebaseStorageNative(
  uri: string,
  uploadId: string,
  fileName: string,
  fileType: string,
  mimeType: string,
  onProgress?: (progress: UploadProgress) => void,
  cancelSignal?: AbortSignal,
): Promise<FirebaseUploadResult> {
  const path = buildStoragePath(uploadId, fileType, fileName);
  const encodedName = encodeURIComponent(path);

  // Pull a fresh Firebase idToken for Storage rules (`request.auth != null`).
  let authHeader: Record<string, string> = {};
  try {
    const token = await firebaseAuth.currentUser?.getIdToken();
    if (token) authHeader = { Authorization: `Firebase ${token}` };
  } catch {
    // Continue without auth header — will fail on locked rules but give a
    // clearer 403 error than a silent network failure.
  }

  if (onProgress) onProgress({ loaded: 0, total: 100, percent: 1 });
  if (cancelSignal?.aborted) throw new Error("Upload cancelled");

  // Try primary bucket; if it 404s (bucket name mismatch), fall back to the
  // alternate name. Some Firebase projects only provision one of the two.
  const buckets = [BUCKET, BUCKET_FALLBACK];
  let lastErr: Error | null = null;

  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    const url = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o?uploadType=media&name=${encodedName}`;

    const task = FileSystem.createUploadTask(
      url,
      uri,
      {
        httpMethod: "POST",
        uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
        headers: {
          "Content-Type": mimeType || "application/octet-stream",
          ...authHeader,
        },
      },
      (data) => {
        if (!onProgress) return;
        const total = data.totalBytesExpectedToSend || 0;
        const loaded = data.totalBytesSent || 0;
        if (total > 0) {
          const percent = Math.max(1, Math.round((loaded / total) * 100));
          onProgress({ loaded, total, percent });
        }
      },
    );

    const onAbort = () => { task.cancelAsync().catch(() => {}); };
    cancelSignal?.addEventListener("abort", onAbort);

    try {
      const result = await task.uploadAsync();
      cancelSignal?.removeEventListener("abort", onAbort);

      if (cancelSignal?.aborted) throw new Error("Upload cancelled");
      if (!result) throw new Error("Upload returned no result");

      if (result.status < 200 || result.status >= 300) {
        let detail = result.body?.slice(0, 300) || "";
        try {
          const j = JSON.parse(result.body) as { error?: { message?: string } };
          if (j?.error?.message) detail = j.error.message;
        } catch {}
        const err = new Error(`Firebase Storage ${result.status}: ${detail}`);
        // Only retry on 404 (bucket not found) — auth/permission errors stay.
        if (result.status === 404 && i < buckets.length - 1) {
          lastErr = err;
          continue;
        }
        throw err;
      }

      const meta = JSON.parse(result.body) as {
        name?: string;
        downloadTokens?: string;
      };
      if (!meta?.name) throw new Error("Firebase Storage returned no object name");

      const tokenParam = meta.downloadTokens ? `&token=${meta.downloadTokens}` : "";
      const downloadUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(meta.name)}?alt=media${tokenParam}`;

      if (onProgress) onProgress({ loaded: 100, total: 100, percent: 100 });

      return { url: downloadUrl, fileName, storagePath: path };
    } catch (err) {
      cancelSignal?.removeEventListener("abort", onAbort);
      const msg = err instanceof Error ? err.message : String(err);
      if (cancelSignal?.aborted || msg.toLowerCase().includes("cancel")) {
        throw new Error("Upload cancelled");
      }
      // Retry on next bucket only for 404; otherwise rethrow.
      if (msg.includes("404") && i < buckets.length - 1) {
        lastErr = err instanceof Error ? err : new Error(msg);
        continue;
      }
      throw err;
    }
  }

  throw lastErr ?? new Error("Firebase Storage upload failed");
}
