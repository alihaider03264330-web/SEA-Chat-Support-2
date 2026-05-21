import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import SEA from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

export default function RegisterScreen() {
  const insets = useSafeAreaInsets();
  const { register } = useAuth();
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"student" | "tutor">("student");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    if (!displayName.trim() || !username.trim() || !password.trim()) {
      setError("Please fill in all fields");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await register(username.trim(), password, displayName.trim(), role);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace("/contacts");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Registration failed";
      setError(msg);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setLoading(false);
    }
  };

  return (
    <LinearGradient colors={[SEA.navy, SEA.navyMid, SEA.navyLight]} style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <Pressable onPress={() => router.back()} style={styles.backBtn}>
              <Feather name="arrow-left" size={22} color={SEA.white} />
            </Pressable>
            <View style={styles.logoCircle}>
              <Text style={styles.logoText}>SEA</Text>
            </View>
            <Text style={styles.tagline}>Create your account</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Get Started</Text>
            <Text style={styles.cardSubtitle}>Join the SEA community</Text>

            <View style={styles.inputGroup}>
              <View style={styles.inputWrap}>
                <Feather name="user" size={18} color={SEA.navyLight} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="Full Name"
                  placeholderTextColor={SEA.textLight}
                  value={displayName}
                  onChangeText={setDisplayName}
                  autoCapitalize="words"
                />
              </View>
              <View style={styles.inputWrap}>
                <Feather name="at-sign" size={18} color={SEA.navyLight} style={styles.inputIcon} />
                <TextInput
                  style={styles.input}
                  placeholder="Username"
                  placeholderTextColor={SEA.textLight}
                  value={username}
                  onChangeText={setUsername}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View style={styles.inputWrap}>
                <Feather name="lock" size={18} color={SEA.navyLight} style={styles.inputIcon} />
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="Password"
                  placeholderTextColor={SEA.textLight}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                />
                <Pressable onPress={() => setShowPassword(!showPassword)} style={styles.eyeBtn}>
                  <Feather name={showPassword ? "eye-off" : "eye"} size={18} color={SEA.textSecondary} />
                </Pressable>
              </View>

              <Text style={styles.roleLabel}>I am registering as a:</Text>
              <View style={styles.roleRow}>
                {(["student", "tutor"] as const).map((r) => {
                  const active = role === r;
                  return (
                    <Pressable
                      key={r}
                      onPress={() => setRole(r)}
                      style={[styles.roleBtn, active && styles.roleBtnActive]}
                    >
                      <Feather
                        name={r === "student" ? "user" : "book-open"}
                        size={18}
                        color={active ? SEA.white : SEA.navyMid}
                      />
                      <Text style={[styles.roleBtnText, active && styles.roleBtnTextActive]}>
                        {r === "student" ? "Student" : "Tutor"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {!!error && (
              <View style={styles.errorBox}>
                <Feather name="alert-circle" size={14} color={SEA.danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <Pressable
              onPress={handleRegister}
              disabled={loading}
              style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
            >
              {loading ? (
                <ActivityIndicator color={SEA.white} />
              ) : (
                <Text style={styles.btnText}>Create Account</Text>
              )}
            </Pressable>

            <Pressable onPress={() => router.back()} style={styles.loginLink}>
              <Text style={styles.loginLinkText}>
                Already have an account?{" "}
                <Text style={styles.loginLinkBold}>Sign In</Text>
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  scroll: { paddingHorizontal: 24 },
  header: { alignItems: "center", marginBottom: 32 },
  backBtn: {
    alignSelf: "flex-start",
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 24,
  },
  logoCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.3)",
    marginBottom: 12,
  },
  logoText: { fontFamily: "Inter_700Bold", fontSize: 22, color: SEA.white, letterSpacing: 2 },
  tagline: { fontFamily: "Inter_400Regular", fontSize: 13, color: "rgba(255,255,255,0.7)" },
  card: {
    backgroundColor: SEA.white,
    borderRadius: 24,
    padding: 28,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 8,
  },
  cardTitle: { fontFamily: "Inter_700Bold", fontSize: 24, color: SEA.textPrimary, marginBottom: 4 },
  cardSubtitle: { fontFamily: "Inter_400Regular", fontSize: 14, color: SEA.textSecondary, marginBottom: 24 },
  inputGroup: { gap: 12, marginBottom: 8 },
  inputWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEA.inputBg,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 52,
    borderWidth: 1,
    borderColor: SEA.border,
  },
  inputIcon: { marginRight: 10 },
  input: {
    flex: 1,
    fontFamily: "Inter_400Regular",
    fontSize: 15,
    color: SEA.textPrimary,
  },
  eyeBtn: { padding: 4 },
  errorBox: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8, marginBottom: 4 },
  errorText: { fontFamily: "Inter_400Regular", fontSize: 13, color: SEA.danger, flex: 1 },
  btn: {
    backgroundColor: SEA.navy,
    borderRadius: 12,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 20,
  },
  btnPressed: { opacity: 0.85 },
  btnText: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: SEA.white },
  loginLink: { alignItems: "center", marginTop: 20 },
  loginLinkText: { fontFamily: "Inter_400Regular", fontSize: 14, color: SEA.textSecondary },
  loginLinkBold: { fontFamily: "Inter_600SemiBold", color: SEA.navyMid },
  roleLabel: {
    fontFamily: "Inter_600SemiBold",
    fontSize: 13,
    color: SEA.textSecondary,
    marginTop: 8,
    marginBottom: 2,
  },
  roleRow: { flexDirection: "row", gap: 10 },
  roleBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 52,
    borderRadius: 12,
    backgroundColor: SEA.inputBg,
    borderWidth: 1.5,
    borderColor: SEA.border,
  },
  roleBtnActive: {
    backgroundColor: SEA.navy,
    borderColor: SEA.navy,
  },
  roleBtnText: {
    fontFamily: "Inter_600SemiBold",
    fontSize: 15,
    color: SEA.navyMid,
  },
  roleBtnTextActive: { color: SEA.white },
});
