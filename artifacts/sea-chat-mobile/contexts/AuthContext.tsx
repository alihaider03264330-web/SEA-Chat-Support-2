import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { onDisconnect, ref as rtdbRef, serverTimestamp, set } from "firebase/database";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";

import { firebaseAuth, rtdb } from "@/lib/firebase";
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

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, displayName: string) => Promise<void>;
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
        if (storedToken && storedUser) {
          setToken(storedToken);
          setUser(JSON.parse(storedUser));
        }
      } catch {
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  // Presence management
  useEffect(() => {
    if (!user) return;
    const uid = String(user.id);

    setPresenceOnline(uid);

    // Refresh presence every 30 s so lastSeen stays current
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

    const uid = String(user.id);
    const tick = () => processGlobalUploadQueue(token, uid, API_BASE).catch(() => {});

    // Run immediately on mount
    tick();

    // Run again every 15 s while in foreground — picks up paused / failed uploads
    // within 15 s of network/connectivity returning, with no user interaction.
    const interval = setInterval(tick, 15_000);

    // Run on every foreground transition so we kick the queue the instant the
    // app is brought back, before the next interval tick.
    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active") tick();
    });

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [token, user]);

  const login = useCallback(async (username: string, password: string) => {
    const email = toFirebaseEmail(username);

    try {
      await signInWithEmailAndPassword(firebaseAuth, email, password);
    } catch (fbErr: any) {
      const isLegacyUser =
        fbErr?.code === "auth/user-not-found" ||
        fbErr?.code === "auth/invalid-credential" ||
        fbErr?.code === "auth/invalid-email";
      if (!isLegacyUser) {
        throw new Error("Incorrect username or password.");
      }
    }

    const res = await fetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Login failed");

    await AsyncStorage.setItem("sea_token", data.token);
    await AsyncStorage.setItem("sea_user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  }, []);

  const register = useCallback(async (
    username: string,
    password: string,
    displayName: string,
  ) => {
    const email = toFirebaseEmail(username);

    try {
      await createUserWithEmailAndPassword(firebaseAuth, email, password);
    } catch (fbErr: any) {
      if (fbErr?.code === "auth/email-already-in-use") {
      } else if (fbErr?.code === "auth/weak-password") {
        throw new Error("Password must be at least 6 characters.");
      } else {
        console.warn("Firebase registration error:", fbErr?.code);
      }
    }

    const res = await fetch(`${API_BASE}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, displayName }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Registration failed");

    await AsyncStorage.setItem("sea_token", data.token);
    await AsyncStorage.setItem("sea_user", JSON.stringify(data.user));
    setToken(data.token);
    setUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    if (user) await setPresenceOffline(String(user.id));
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
