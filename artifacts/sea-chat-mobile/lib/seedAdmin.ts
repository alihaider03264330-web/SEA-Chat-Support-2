import AsyncStorage from "@react-native-async-storage/async-storage";
import { deleteApp, getApp, getApps, initializeApp } from "firebase/app";
import { createUserWithEmailAndPassword, getAuth, signOut } from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore/lite";

import { firestore, uidToNumericId } from "./firebase";

const SEED_FLAG = "sea_admin_seeded_alihaider_v1";
const ADMIN_USERNAME = "Ali Haider";
const ADMIN_DISPLAY = "Ali Haider";
const ADMIN_PASSWORD = "admin123";
const ADMIN_EMAIL = "alihaider@sea.chatsupport.app";

export async function seedDefaultAdmin(): Promise<void> {
  try {
    const done = await AsyncStorage.getItem(SEED_FLAG);
    if (done === "1") return;

    const primary = getApp();
    const seedAppName = `seed-admin-${Date.now()}`;
    const seedApp = initializeApp(primary.options, seedAppName);
    const seedAuth = getAuth(seedApp);

    let uid: string | null = null;
    try {
      const cred = await createUserWithEmailAndPassword(
        seedAuth,
        ADMIN_EMAIL,
        ADMIN_PASSWORD,
      );
      uid = cred.user.uid;
    } catch (e: unknown) {
      const code = (e as { code?: string })?.code ?? "";
      if (code === "auth/email-already-in-use") {
        await AsyncStorage.setItem(SEED_FLAG, "1");
        if (getApps().some((a) => a.name === seedAppName)) {
          await deleteApp(seedApp).catch(() => {});
        }
        return;
      }
      if (getApps().some((a) => a.name === seedAppName)) {
        await deleteApp(seedApp).catch(() => {});
      }
      return;
    }

    try {
      const ref = doc(firestore, "users", uid);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          uid,
          numericId: uidToNumericId(uid),
          username: ADMIN_USERNAME,
          displayName: ADMIN_DISPLAY,
          role: "superadmin",
          createdAt: new Date().toISOString(),
        });
      }
    } finally {
      try {
        await signOut(seedAuth);
      } catch {}
      if (getApps().some((a) => a.name === seedAppName)) {
        await deleteApp(seedApp).catch(() => {});
      }
    }

    await AsyncStorage.setItem(SEED_FLAG, "1");
  } catch {
    // non-critical
  }
}
