import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { doc, getDoc, setDoc } from "firebase/firestore/lite";
import { onDisconnect, ref as rtdbRef, serverTimestamp, set } from "firebase/database";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";

import { firebaseAuth, firestore, rtdb, uidToNumericId } from "@/lib/firebase";
import { clearPushTokenFromRTDB } from "@/lib/pushNotify";
import { processGlobalUploadQueue } from "@/lib/uploadQueue";

const API_BASE = `https://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

function toFirebaseEmail(username: string): string {
  return `${username.toLowerCase().replace(/[^a-z0-9]/g, "")}@sea.chatsupport.app`;
}

export interface User {
  id: number;
  username: string;
  displayName: string;
  role: string;
}

interface FirestoreUserDoc {
  uid: string;
  numericId: number;
  username: string;
  displayName: string;
  role: string;
  createdAt: number;
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, displayName: string, role: "student" | "tutor") => Promise<void>;
  logout: () => Promise<void>;
  apiBase: string;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function setPresenceOnline(userId: string) {
  try {
    const presenceRef = rtdbRef(rtdb, `/presence/${userId}`);
    await set(presenceRef, { online: true, lastSeen: serverTimestamp() });
    onDisconnect(presenceRef).set({ online: false, lastSeen: serverTimestamp() });
  } catch {}
}

async function setPresenceOffline(userId: string) {
  try {
    const presenceRef = rtdbRef(rtdb, `/presence/${userId}`);
    await set(presenceRef, { online: false, lastSeen: serverTimestamp() });
  } catch {}
}

async function ensureFirestoreProfile(uid: string, username: string, displayName: string, role = "student"): Promise<FirestoreUserDoc> {
  const userDocRef = doc(firestore, "users", uid);
  const snap = await getDoc(userDocRef);

  if (snap.exists()) {
    return snap.data() as FirestoreUserDoc;
  }

  const profile: FirestoreUserDoc = {
    uid,
    numericId: uidToNumericId(uid),
    username,
    displayName: displayName || username,
    role,
    createdAt: Date.now(),
  };
  await setDoc(userDocRef, profile);
  return profile;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const presenceIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const storedToken = await AsyncStorage.getItem("sea_token");
        const storedUser = await AsyncStorage.getItem("sea_user");
        if (!storedToken || !storedUser) return;

        // Upgrade guard for users coming from a pre-persistence build of the
        // app: in that build Firebase Auth used in-memory persistence, so on
        // every cold start firebaseAuth.currentUser is null. The legacy app
        // token (`sea_token` / `sea_user`) would otherwise make us look logged
        // in while every RTDB / Storage write silently fails the new
        // `auth != null` rules.
        //
        // Wait for Firebase to attempt restoring its persisted session, and
        // if there is no current user, treat the legacy session as expired:
        // clear it and force the user back to the login screen so they
        // re-authenticate with Firebase under AsyncStorage persistence.
        // Defensive: `authStateReady` exists in firebase-js-sdk 9.7+, but if
        // the auth instance ever falls back to an older shape (or our shim
        // initialization fails entirely), don't crash the guard.
        try {
          if (typeof (firebaseAuth as any).authStateReady === "function") {
            await firebaseAuth.authStateReady();
          } else {
            // Give Firebase a brief window to hydrate persisted state.
            await new Promise((r) => setTimeout(r, 400));
          }
        } catch (readyErr) {
          // eslint-disable-next-line no-console
          console.warn("[auth-guard] authStateReady threw:", readyErr);
        }
        if (!firebaseAuth.currentUser) {
          await AsyncStorage.removeItem("sea_token");
          await AsyncStorage.removeItem("sea_user");
          return;
        }

        // Refresh the ID token from Firebase so the value we hand to the API
        // is current rather than the (potentially expired) stored one.
        try {
          const fresh = await firebaseAuth.currentUser.getIdToken();
          if (fresh && fresh !== storedToken) {
            await AsyncStorage.setItem("sea_token", fresh);
            setToken(fresh);
          } else {
            setToken(storedToken);
          }
        } catch {
          setToken(storedToken);
        }
        setUser(JSON.parse(storedUser));
      } catch {
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!user) return;
    const uid = String(user.id);

    setPresenceOnline(uid);

    presenceIntervalRef.current = setInterval(() => {
      setPresenceOnline(uid);
    }, 30_000);

    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active") {
        setPresenceOnline(uid);
      } else if (nextState === "background" || nextState === "inactive") {
        setPresenceOffline(uid);
      }
    });

    return () => {
      clearInterval(presenceIntervalRef.current!);
      presenceIntervalRef.current = null;
      sub.remove();
      setPresenceOffline(uid);
    };
  }, [user]);

  useEffect(() => {
    if (!token || !user) return;
    // One-shot drain of any stale items left from a previous app version.
    // New uploads go directly to Firebase Storage and never enqueue, so no
    // periodic retry is needed.
    const uid = String(user.id);
    processGlobalUploadQueue(token, uid, API_BASE).catch(() => {});
  }, [token, user]);

  const login = useCallback(async (username: string, password: string) => {
    const email = toFirebaseEmail(username);

    let credential;
    try {
      credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
    } catch (fbErr: any) {
      const code = fbErr?.code ?? "";
      // Log the raw error so it shows up in `adb logcat` / Expo dev tools when
      // debugging "Login failed" reports in the field.
      // eslint-disable-next-line no-console
      console.error("[login] signInWithEmailAndPassword failed:", code);
      // eslint-disable-next-line no-console
      if (__DEV__) console.error("[login] raw:", fbErr?.message, fbErr);
      if (
        code === "auth/user-not-found" ||
        code === "auth/invalid-credential" ||
        code === "auth/wrong-password"
      ) {
        throw new Error("Incorrect username or password.");
      }
      if (code === "auth/network-request-failed") {
        throw new Error("Network error. Check your internet and try again.");
      }
      if (code === "auth/too-many-requests") {
        throw new Error("Too many attempts. Please wait a moment and try again.");
      }
      throw new Error("Login failed. Please try again.");
    }

    // Everything below runs AFTER Firebase Auth has accepted the credentials.
    // These steps still talk to Firebase services (Auth.getIdToken, Firestore
    // for the user profile doc) and any of them can throw a `[FirebaseError]`
    // that previously bubbled to the login screen verbatim — for example a
    // `permission-denied` from a Firestore rules misconfiguration, which is
    // confusing because the user just successfully authenticated. Wrap each
    // step and surface a clean, actionable message instead.
    const { uid } = credential.user;

    let idToken: string;
    try {
      idToken = await credential.user.getIdToken();
    } catch (tokErr: any) {
      // eslint-disable-next-line no-console
      console.error("[login] getIdToken failed:", tokErr?.code);
      // eslint-disable-next-line no-console
      if (__DEV__) console.error("[login] getIdToken raw:", tokErr?.message, tokErr);
      throw new Error("Signed in, but couldn't get a session token. Please try again.");
    }

    let profile: FirestoreUserDoc;
    try {
      profile = await ensureFirestoreProfile(uid, username, username);
    } catch (fsErr: any) {
      // eslint-disable-next-line no-console
      console.error("[login] ensureFirestoreProfile failed:", fsErr?.code);
      // eslint-disable-next-line no-console
      if (__DEV__) console.error("[login] fs raw:", fsErr?.message, fsErr);
      const code = fsErr?.code ?? "";
      const message = String(fsErr?.message ?? "");
      if (code === "permission-denied" || /permission|insufficient/i.test(message)) {
        throw new Error(
          "Signed in, but couldn't load your profile. The Firestore security rules are blocking reads — please update them to allow authenticated users.",
        );
      }
      if (code === "unavailable" || /network/i.test(message)) {
        throw new Error("Signed in, but the network dropped. Please try again.");
      }
      throw new Error("Signed in, but loading your profile failed. Please try again.");
    }

    const userData: User = {
      id: profile.numericId,
      username: profile.username,
      displayName: profile.displayName,
      role: profile.role,
    };

    try {
      await AsyncStorage.setItem("sea_token", idToken);
      await AsyncStorage.setItem("sea_user", JSON.stringify(userData));
    } catch (storageErr: any) {
      // eslint-disable-next-line no-console
      console.error("[login] AsyncStorage write failed:", storageErr);
      // Non-fatal — still set in-memory state so the user can use the app.
    }
    setToken(idToken);
    setUser(userData);
  }, []);

  const register = useCallback(async (
    username: string,
    password: string,
    displayName: string,
    role: "student" | "tutor",
  ) => {
    const email = toFirebaseEmail(username);

    let credential;
    try {
      credential = await createUserWithEmailAndPassword(firebaseAuth, email, password);
    } catch (fbErr: any) {
      const code = fbErr?.code ?? "";
      // eslint-disable-next-line no-console
      console.error("[register] createUserWithEmailAndPassword failed:", code);
      // eslint-disable-next-line no-console
      if (__DEV__) console.error("[register] raw:", fbErr?.message, fbErr);
      if (code === "auth/email-already-in-use") {
        throw new Error("That username is already taken.");
      }
      if (code === "auth/weak-password") {
        throw new Error("Password must be at least 6 characters.");
      }
      if (code === "auth/network-request-failed") {
        throw new Error("Network error. Check your internet and try again.");
      }
      throw new Error("Registration failed. Please try again.");
    }

    // See the matching block in `login()` — these post-signUp calls must not
    // be left unwrapped, because a Firestore permission-denied here would
    // surface to the user as a cryptic `[FirebaseError]`.
    const { uid } = credential.user;

    let idToken: string;
    try {
      idToken = await credential.user.getIdToken();
    } catch (tokErr: any) {
      // eslint-disable-next-line no-console
      console.error("[register] getIdToken failed:", tokErr?.code);
      // eslint-disable-next-line no-console
      if (__DEV__) console.error("[register] getIdToken raw:", tokErr?.message, tokErr);
      throw new Error("Account created, but couldn't get a session token. Please try logging in.");
    }

    const safeRole: "student" | "tutor" = role === "tutor" ? "tutor" : "student";
    let profile: FirestoreUserDoc;
    try {
      profile = await ensureFirestoreProfile(uid, username, displayName || username, safeRole);
    } catch (fsErr: any) {
      // eslint-disable-next-line no-console
      console.error("[register] ensureFirestoreProfile failed:", fsErr?.code);
      // eslint-disable-next-line no-console
      if (__DEV__) console.error("[register] fs raw:", fsErr?.message, fsErr);
      const code = fsErr?.code ?? "";
      const message = String(fsErr?.message ?? "");
      if (code === "permission-denied" || /permission|insufficient/i.test(message)) {
        throw new Error(
          "Account created, but couldn't save your profile. The Firestore security rules are blocking writes — please update them to allow authenticated users.",
        );
      }
      throw new Error("Account created, but saving your profile failed. Please try logging in.");
    }

    const userData: User = {
      id: profile.numericId,
      username: profile.username,
      displayName: profile.displayName,
      role: profile.role,
    };

    try {
      await AsyncStorage.setItem("sea_token", idToken);
      await AsyncStorage.setItem("sea_user", JSON.stringify(userData));
    } catch (storageErr: any) {
      // eslint-disable-next-line no-console
      console.error("[register] AsyncStorage write failed:", storageErr);
    }
    setToken(idToken);
    setUser(userData);
  }, []);

  const logout = useCallback(async () => {
    if (user) {
      await setPresenceOffline(String(user.id));
      // Drop this device's push token so we stop receiving notifications
      // after sign-out (and a future user on this device doesn't inherit it).
      await clearPushTokenFromRTDB(String(user.id));
    }
    try {
      await signOut(firebaseAuth);
    } catch {}
    await AsyncStorage.removeItem("sea_token");
    await AsyncStorage.removeItem("sea_user");
    setToken(null);
    setUser(null);
  }, [user]);

  return (
    <AuthContext.Provider value={{ user, token, isLoading, login, register, logout, apiBase: API_BASE }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be inside AuthProvider");
  return ctx;
}
