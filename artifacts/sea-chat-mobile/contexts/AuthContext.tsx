import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

import { firebaseAuth } from "@/lib/firebase";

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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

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

  const login = useCallback(async (username: string, password: string) => {
    const email = toFirebaseEmail(username);

    // 1. Firebase Auth — validates credentials and creates the Firebase session
    try {
      await signInWithEmailAndPassword(firebaseAuth, email, password);
    } catch (fbErr: any) {
      // If the user has no Firebase account yet (legacy user), we still allow
      // login via the existing API. For a brand-new account the error will be
      // re-thrown after the API call also fails.
      const isLegacyUser =
        fbErr?.code === "auth/user-not-found" ||
        fbErr?.code === "auth/invalid-credential" ||
        fbErr?.code === "auth/invalid-email";
      if (!isLegacyUser) {
        // Wrong password or other Firebase error — surface it
        throw new Error("Incorrect username or password.");
      }
    }

    // 2. Existing API — gets the user profile (id, role, displayName) and token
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

    // 1. Firebase Auth — create the Firebase account first
    try {
      await createUserWithEmailAndPassword(firebaseAuth, email, password);
    } catch (fbErr: any) {
      if (fbErr?.code === "auth/email-already-in-use") {
        // Firebase account already exists — continue to API registration
        // so the user can re-create their API account if needed.
      } else if (fbErr?.code === "auth/weak-password") {
        throw new Error("Password must be at least 6 characters.");
      } else {
        // Firebase configuration issue — still allow API registration
        console.warn("Firebase registration error:", fbErr?.code);
      }
    }

    // 2. Existing API — create the user profile for contacts & admin panel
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
    try {
      await signOut(firebaseAuth);
    } catch {
      // Ignore Firebase sign-out errors
    }
    await AsyncStorage.removeItem("sea_token");
    await AsyncStorage.removeItem("sea_user");
    setToken(null);
    setUser(null);
  }, []);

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
