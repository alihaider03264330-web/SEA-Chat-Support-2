import { Feather } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { signInWithEmailAndPassword } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore/lite";

import { firebaseAuth, firestore } from "@/lib/firebase";

function toFirebaseEmail(username: string): string {
  return `${username.toLowerCase().replace(/[^a-z0-9]/g, "")}@sea.chatsupport.app`;
}

export default function AdminLoginScreen() {
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) {
      setError("Please fill in all fields");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const email = toFirebaseEmail(username.trim());
      const credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
      const { uid } = credential.user;

      const snap = await getDoc(doc(firestore, "users", uid));
      const role = snap.exists() ? (snap.data().role as string) : "";

      if (role !== "admin" && role !== "superadmin") {
        await firebaseAuth.signOut();
        throw new Error("Access denied. Admin account required.");
      }

      const idToken = await credential.user.getIdToken();
      await AsyncStorage.setItem("sea_admin_token", idToken);
      await AsyncStorage.setItem("sea_admin_user", username.trim());
      router.replace("/admin/dashboard");
    } catch (e: unknown) {
      const code = (e as any)?.code ?? "";
      if (code === "auth/user-not-found" || code === "auth/wrong-password" || code === "auth/invalid-credential") {
        setError("Incorrect username or password.");
      } else {
        setError(e instanceof Error ? e.message : "Login failed");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <LinearGradient colors={["#0f172a", "#1e3a5f"]} style={styles.bg}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.center}>
        <View style={[styles.card, { marginTop: insets.top }]}>
          <View style={styles.iconWrap}>
            <Feather name="shield" size={36} color="#60a5fa" />
          </View>
          <Text style={styles.title}>SEA Admin</Text>
          <Text style={styles.subtitle}>Super-admin access only</Text>

          <View style={styles.inputWrap}>
            <Feather name="user" size={18} color="#64748b" style={styles.inputIcon} />
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={setUsername}
              placeholder="Admin username"
              placeholderTextColor="#64748b"
              autoCapitalize="none"
            />
          </View>

          <View style={styles.inputWrap}>
            <Feather name="lock" size={18} color="#64748b" style={styles.inputIcon} />
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Admin password"
              placeholderTextColor="#64748b"
              secureTextEntry={!showPassword}
              autoCapitalize="none"
            />
            <Pressable onPress={() => setShowPassword(!showPassword)}>
              <Feather name={showPassword ? "eye-off" : "eye"} size={18} color="#64748b" />
            </Pressable>
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Pressable style={styles.loginBtn} onPress={handleLogin} disabled={loading}>
            {loading ? <ActivityIndicator color="#fff" /> : <Text style={styles.loginBtnText}>Sign In as Admin</Text>}
          </Pressable>

          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <Text style={styles.backText}>← Back to app</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  bg: { flex: 1 },
  center: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
  card: {
    backgroundColor: "#1e293b",
    borderRadius: 20,
    padding: 28,
    borderWidth: 1,
    borderColor: "#334155",
  },
  iconWrap: {
    width: 72,
    height: 72,
    borderRadius: 20,
    backgroundColor: "rgba(59,130,246,0.15)",
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginBottom: 16,
    borderWidth: 1,
    borderColor: "rgba(59,130,246,0.3)",
  },
  title: { fontFamily: "Inter_700Bold", fontSize: 24, color: "#f1f5f9", textAlign: "center" },
  subtitle: { fontFamily: "Inter_400Regular", fontSize: 13, color: "#64748b", textAlign: "center", marginTop: 4, marginBottom: 28 },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#0f172a",
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 52,
    borderWidth: 1,
    borderColor: "#334155",
    marginBottom: 14,
  },
  inputIcon: { marginRight: 10 },
  input: { flex: 1, fontFamily: "Inter_400Regular", fontSize: 15, color: "#f1f5f9" },
  error: { fontFamily: "Inter_400Regular", fontSize: 13, color: "#f87171", marginBottom: 12, textAlign: "center" },
  loginBtn: {
    backgroundColor: "#3b82f6",
    borderRadius: 12,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  loginBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: "#fff" },
  backBtn: { alignItems: "center", marginTop: 20 },
  backText: { fontFamily: "Inter_400Regular", fontSize: 14, color: "#64748b" },
});
