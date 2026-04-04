import AsyncStorage from "@react-native-async-storage/async-storage";

export interface PendingUpload {
  id: string;
  uri: string;
  fileName: string;
  mimeType: string;
  fileType: "image" | "pdf" | "voice" | "video";
  senderId: string;
  receiverId: string;
  chatId: string;
  rtdbKey: string | null;
  timestamp: string;
  retries: number;
}

const QUEUE_KEY = "sea_upload_queue_v2";
const MAX_RETRIES = 3;

export async function enqueueUpload(
  item: Omit<PendingUpload, "retries">
): Promise<void> {
  const queue = await getUploadQueue();
  queue.push({ ...item, retries: 0 });
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export async function getUploadQueue(): Promise<PendingUpload[]> {
  try {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as PendingUpload[]) : [];
  } catch {
    return [];
  }
}

export async function dequeueUpload(id: string): Promise<void> {
  const queue = await getUploadQueue();
  await AsyncStorage.setItem(
    QUEUE_KEY,
    JSON.stringify(queue.filter((q) => q.id !== id))
  );
}

export async function incrementUploadRetry(id: string): Promise<boolean> {
  const queue = await getUploadQueue();
  const updated = queue.map((q) =>
    q.id === id ? { ...q, retries: q.retries + 1 } : q
  );
  const item = updated.find((q) => q.id === id);
  if (item && item.retries >= MAX_RETRIES) {
    await AsyncStorage.setItem(
      QUEUE_KEY,
      JSON.stringify(updated.filter((q) => q.id !== id))
    );
    return false;
  }
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(updated));
  return true;
}

export async function clearUploadQueue(): Promise<void> {
  await AsyncStorage.removeItem(QUEUE_KEY);
}

export interface UploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export function uploadWithProgress(
  url: string,
  uri: string,
  fileName: string,
  mimeType: string,
  fileType: string,
  token: string,
  onProgress?: (progress: UploadProgress) => void
): Promise<{ url: string; fileName: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    if (xhr.upload && onProgress) {
      xhr.upload.addEventListener("progress", (e) => {
        if (e.lengthComputable) {
          onProgress({
            loaded: e.loaded,
            total: e.total,
            percent: Math.round((e.loaded / e.total) * 100),
          });
        }
      });
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const json = JSON.parse(xhr.responseText);
          resolve({ url: json.url, fileName: json.fileName });
        } catch {
          reject(new Error("Invalid server response"));
        }
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.ontimeout = () => reject(new Error("Upload timed out"));

    xhr.timeout = 5 * 60 * 1000;

    const formData = new FormData();
    formData.append("file", { uri, name: fileName, type: mimeType } as unknown as Blob);
    formData.append("type", fileType);
    xhr.send(formData);
  });
}
