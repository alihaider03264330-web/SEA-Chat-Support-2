import { ref as storageRef, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { firebaseStorage } from "./firebase";
import type { UploadProgress } from "./uploadQueue";

export interface FirebaseUploadResult {
  url: string;
  fileName: string;
  storagePath: string;
}

const FOLDER_BY_TYPE: Record<string, string> = {
  pdf: "pdfs",
  image: "images",
  video: "videos",
  voice: "voice",
};

function buildStoragePath(
  uploadId: string,
  fileType: string,
  fileName: string
): string {
  const folder = FOLDER_BY_TYPE[fileType] || "files";
  // Strip path separators from filename to keep the storage tree flat
  const safeName = fileName.replace(/[\\/]/g, "_");
  return `chat/${folder}/${uploadId}_${safeName}`;
}

/**
 * Upload a local file URI directly to Firebase Storage with native resumable
 * support. Bypasses the API server entirely — no body size limits, no proxy
 * timeouts. Works in React Native by converting the file URI to a Blob via
 * fetch.
 *
 * The Firebase JS SDK's uploadBytesResumable handles:
 *   - chunked HTTP requests under the hood
 *   - automatic retries on transient errors
 *   - byte-level resume after network failure
 *   - cancel via task.cancel()
 */
export async function uploadToFirebaseStorage(
  uri: string,
  uploadId: string,
  fileName: string,
  fileType: string,
  mimeType: string,
  onProgress?: (progress: UploadProgress) => void,
  cancelSignal?: AbortSignal
): Promise<FirebaseUploadResult> {
  const path = buildStoragePath(uploadId, fileType, fileName);
  const ref = storageRef(firebaseStorage, path);

  // Convert local URI -> Blob (RN supports this via fetch)
  const response = await fetch(uri);
  const blob = await response.blob();

  if (cancelSignal?.aborted) throw new Error("Upload cancelled");

  const task = uploadBytesResumable(ref, blob, {
    contentType: mimeType,
    customMetadata: { uploadId, fileType, originalName: fileName },
  });

  // Wire abort signal to Firebase's cancel
  const onAbort = () => {
    try { task.cancel(); } catch {}
  };
  cancelSignal?.addEventListener("abort", onAbort);

  if (onProgress) onProgress({ loaded: 0, total: blob.size || 100, percent: 1 });

  return new Promise<FirebaseUploadResult>((resolve, reject) => {
    task.on(
      "state_changed",
      (snap) => {
        if (onProgress && snap.totalBytes > 0) {
          const percent = Math.max(
            1,
            Math.round((snap.bytesTransferred / snap.totalBytes) * 100)
          );
          onProgress({
            loaded: snap.bytesTransferred,
            total: snap.totalBytes,
            percent,
          });
        }
      },
      (err) => {
        cancelSignal?.removeEventListener("abort", onAbort);
        // Firebase throws "storage/canceled" when task.cancel() is invoked
        const code = (err as { code?: string })?.code;
        if (code === "storage/canceled") {
          reject(new Error("Upload cancelled"));
        } else {
          reject(err);
        }
      },
      async () => {
        cancelSignal?.removeEventListener("abort", onAbort);
        try {
          const url = await getDownloadURL(task.snapshot.ref);
          resolve({ url, fileName, storagePath: path });
        } catch (err) {
          reject(err);
        }
      }
    );
  });
}
