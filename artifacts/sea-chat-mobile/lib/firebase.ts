import { initializeApp, getApps } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getDatabase } from "firebase/database";
import { getStorage } from "firebase/storage";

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

export const firebaseAuth = getAuth(app);
export const rtdb = getDatabase(app);
export const firebaseStorage = getStorage(app);

export function getChatId(id1: string, id2: string): string {
  const a = Number(id1);
  const b = Number(id2);
  return isNaN(a) || isNaN(b)
    ? [id1, id2].sort().join("_")
    : `${Math.min(a, b)}_${Math.max(a, b)}`;
}
