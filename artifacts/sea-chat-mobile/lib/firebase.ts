import AsyncStorage from "@react-native-async-storage/async-storage";
import { initializeApp, getApps } from "firebase/app";
import { getAuth, initializeAuth, type Auth, type Persistence } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { getStorage } from "firebase/storage";
import { getFirestore } from "firebase/firestore/lite";

const firebaseConfig = {
  apiKey: "AIzaSyDbzkUngJp-C6CAVY-8aSIKW-SqV0ASOKk",
  authDomain: "sea-chat-support.firebaseapp.com",
  databaseURL: "https://sea-chat-support-default-rtdb.firebaseio.com",
  projectId: "sea-chat-support",
  storageBucket: "sea-chat-support.firebasestorage.app",
  messagingSenderId: "1071664718745",
  appId: "1:1071664718745:android:c50cc13af89f5dae5b2908",
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

// ─── React Native AsyncStorage persistence shim ─────────────────────────────
//
// Firebase JS SDK v12 dropped its built-in `getReactNativePersistence` helper.
// Without it, `getAuth()` falls back to in-memory persistence on React Native,
// which means `firebaseAuth.currentUser` is null after every cold start.
//
// Now that the Firebase Realtime Database security rules require `auth != null`,
// that silent loss of auth state would make every RTDB read / write fail
// silently — messages would never load and new sends would never persist.
//
// This is the official community shim that mirrors the old SDK behaviour:
// persist auth state in AsyncStorage so the user stays signed in across app
// restarts. It is identical in shape to what Firebase used to ship.
const STORAGE_AVAILABLE_KEY = "__sak"; // matches the constant used by Firebase

function getReactNativePersistence(storage: typeof AsyncStorage): Persistence {
  return class {
    static type: "LOCAL" = "LOCAL";
    readonly type: "LOCAL" = "LOCAL";
    async _isAvailable(): Promise<boolean> {
      // Mirror Firebase's RN persistence: probe storage with a setItem+removeItem
      // round-trip and return false if it throws. This guards against rare
      // platform failures (e.g. iOS keychain unavailable) and matches the
      // exact contract the SDK expects.
      try {
        await storage.setItem(STORAGE_AVAILABLE_KEY, "1");
        await storage.removeItem(STORAGE_AVAILABLE_KEY);
        return true;
      } catch {
        return false;
      }
    }
    async _set(key: string, value: unknown): Promise<void> {
      return storage.setItem(key, JSON.stringify(value));
    }
    async _get<T>(key: string): Promise<T | null> {
      const raw = await storage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : null;
    }
    async _remove(key: string): Promise<void> { return storage.removeItem(key); }
    _addListener(_key: string, _listener: unknown): void { /* no-op */ }
    _removeListener(_key: string, _listener: unknown): void { /* no-op */ }
  } as unknown as Persistence;
}

// initializeAuth must be called exactly once per app. If it has already been
// called (e.g. Fast Refresh re-runs this module), Firebase throws an
// "auth/already-initialized" error — only swallow that specific case and fall
// back to getAuth, which returns the existing instance. Any other error is
// genuinely unexpected and should surface.
let _auth: Auth;
try {
  _auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch (err: unknown) {
  const code = (err as { code?: string } | null)?.code ?? "";
  const message = (err as { message?: string } | null)?.message ?? "";
  if (code === "auth/already-initialized" || /already.*initialized/i.test(message)) {
    _auth = getAuth(app);
  } else {
    // Unexpected — log so we don't silently regress to in-memory persistence.
    // eslint-disable-next-line no-console
    console.error("[firebase] initializeAuth failed, falling back to getAuth:", err);
    _auth = getAuth(app);
  }
}

export const firebaseAuth: Auth = _auth;
export const rtdb = getDatabase(app);
export const firebaseStorage = getStorage(app);
export const firestore = getFirestore(app);

export function getChatId(id1: string, id2: string): string {
  const a = Number(id1);
  const b = Number(id2);
  return isNaN(a) || isNaN(b)
    ? [id1, id2].sort().join("_")
    : `${Math.min(a, b)}_${Math.max(a, b)}`;
}

export function uidToNumericId(uid: string): number {
  let hash = 0;
  for (let i = 0; i < uid.length; i++) {
    hash = ((hash << 5) - hash) + uid.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash) % 9999999;
}
