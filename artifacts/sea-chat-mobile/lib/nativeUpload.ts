import * as FileSystem from "expo-file-system/legacy";
import type { UploadProgress } from "./uploadQueue";

export interface NativeUploadResult {
  url: string;
  fileName: string;
}

/**
 * Upload a local file via expo-file-system's native createUploadTask.
 *
 * Why this is the right approach for mobile:
 * - Streams the file from disk to the network natively — never loads it into
 *   the JS heap. A 200 MB video uses ~0 MB of JS memory.
 * - Multipart/form-data is built natively, so it works with our existing
 *   /api/media/upload endpoint (multer.single("file")).
 * - Progress callbacks fire from native code at ~100 ms intervals.
 * - Survives JS thread brief pauses (the native upload keeps going while JS
 *   is paused; only progress callbacks pause).
 * - No base64, no JSON body, no 12-parallel OOM crashes.
 */
export function uploadFileNative(
  apiDomain: string,
  uri: string,
  fileName: string,
  fileType: string,
  mimeType: string,
  token: string,
  onProgress?: (progress: UploadProgress) => void,
  cancelSignal?: AbortSignal
): Promise<NativeUploadResult> {
  return new Promise(async (resolve, reject) => {
    const url = `https://${apiDomain}/api/media/upload`;

    // Report 1% immediately so the UI shows progress has started
    if (onProgress) onProgress({ loaded: 0, total: 100, percent: 1 });

    const task = FileSystem.createUploadTask(
      url,
      uri,
      {
        httpMethod: "POST",
        uploadType: FileSystem.FileSystemUploadType.MULTIPART,
        fieldName: "file",
        mimeType,
        parameters: { type: fileType },
        headers: {
          Authorization: `Bearer ${token}`,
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
      }
    );

    // Wire abort
    const onAbort = () => {
      task.cancelAsync().catch(() => {});
    };
    cancelSignal?.addEventListener("abort", onAbort);

    try {
      const result = await task.uploadAsync();
      cancelSignal?.removeEventListener("abort", onAbort);

      if (cancelSignal?.aborted) {
        reject(new Error("Upload cancelled"));
        return;
      }

      if (!result) {
        reject(new Error("Upload returned no result"));
        return;
      }

      if (result.status < 200 || result.status >= 300) {
        reject(new Error(`Upload HTTP ${result.status}: ${result.body?.slice(0, 200)}`));
        return;
      }

      try {
        const json = JSON.parse(result.body) as { url: string; fileName?: string };
        resolve({ url: json.url, fileName: json.fileName ?? fileName });
      } catch {
        reject(new Error("Server returned invalid JSON"));
      }
    } catch (err) {
      cancelSignal?.removeEventListener("abort", onAbort);
      const msg = err instanceof Error ? err.message : String(err);
      if (cancelSignal?.aborted || msg.toLowerCase().includes("cancel")) {
        reject(new Error("Upload cancelled"));
      } else {
        reject(err);
      }
    }
  });
}
