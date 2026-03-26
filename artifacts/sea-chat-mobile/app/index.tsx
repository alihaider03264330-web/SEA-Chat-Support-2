import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import SEA from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

const isWeb = Platform.OS === "web";

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const { login, user, isLoading } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const logoAnim = useRef(new Animated.Value(isWeb ? 1 : 0)).current;
  const formAnim = useRef(new Animated.Value(isWeb ? 1 : 0)).current;

  const adminTapCount = useRef(0);
  const adminTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleAdminTap = () => {
    adminTapCount.current += 1;
    if (adminTapTimer.current) clearTimeout(adminTapTimer.current);
    adminTapTimer.current = setTimeout(() => {
      adminTapCount.current = 0;
    }, 2000);
    if (adminTapCount.current >= 5) {
      adminTapCount.current = 0;
      if (adminTapTimer.current) clearTimeout(adminTapTimer.current);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.push("/admin");
    }
  };

  useEffect(() => {
    if (isWeb) return;
    Animated.sequence([
      Animated.timing(logoAnim, { toValue: 1, duration: 600, useNativeDriver: false }),
      Animated.timing(formAnim, { toValue: 1, duration: 500, useNativeDriver: false }),
    ]).start();
  }, []);

  useEffect(() => {
    if (!isLoading && user) {
      router.replace("/contacts");
    }
  }, [user, isLoading]);

  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) {
      setError("Please fill in all fields");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await login(username.trim(), password);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace("/contacts");
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Login failed";
      setError(msg);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      setLoading(false);
    }
  };

  if (isLoading) {
    return (
      <LinearGradient colors={[SEA.navy, SEA.navyMid, SEA.navyLight]} style={styles.loadingContainer}>
        <ActivityIndicator color={SEA.white} size="large" />
      </LinearGradient>
    );
  }

  const webTopPad = isWeb ? 67 : 0;
  const webBotPad = isWeb ? 34 : 0;

  return (
    <LinearGradient colors={[SEA.navy, SEA.navyMid, SEA.navyLight]} style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.flex}
      >
        <View style={[
          styles.inner,
          {
            paddingTop: insets.top + webTopPad + 40,
            paddingBottom: insets.bottom + webBotPad + 24,
          }
        ]}>
          <Animated.View style={[styles.logoArea, { opacity: logoAnim }]}>
            <Pressable onPress={handleAdminTap}>
              <View style={styles.logoCircle}>
                <Text style={styles.logoText}>SEA</Text>
              </View>
            </Pressable>
            <Text style={styles.appName}>Spiritual Ethics Academy</Text>
            <Text style={styles.tagline}>Secrets Of Success, Wide Open</Text>
          </Animated.View>

          <Animated.View style={[styles.card, { opacity: formAnim }]}>
            <Text style={styles.cardTitle}>Welcome back</Text>
            <Text style={styles.cardSubtitle}>Sign in to your account</Text>

            <View style={styles.inputGroup}>
              <View style={styles.inputWrap}>
                <Feather name="user" size={18} color={SEA.navyLight} style={styles.inputIcon} />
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
            </View>

            {!!error && (
              <View style={styles.errorBox}>
                <Feather name="alert-circle" size={14} color={SEA.danger} />
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            <Pressable
              onPress={handleLogin}
              disabled={loading}
              style={({ pressed }) => [styles.loginBtn, pressed && styles.loginBtnPressed]}
            >
              {loading ? (
                <ActivityIndicator color={SEA.white} />
              ) : (
                <Text style={styles.loginBtnText}>Sign In</Text>
              )}
            </Pressable>

            <Pressable onPress={() => router.push("/register")} style={styles.registerLink}>
              <Text style={styles.registerLinkText}>
                Don&apos;t have an account?{" "}
                <Text style={styles.registerLinkBold}>Register</Text>
              </Text>
            </Pressable>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  loadingContainer: { flex: 1, alignItems: "center", justifyContent: "center" },
  container: { flex: 1 },
  flex: { flex: 1 },
  inner: { flex: 1, paddingHorizontal: 24, justifyContent: "center" },
  logoArea: { alignItems: "center", marginBottom: 40 },
  logoCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.3)",
    marginBottom: 16,
  },
  logoText: { fontFamily: "Inter_700Bold", fontSize: 28, color: SEA.white, letterSpacing: 2 },
  appName: { fontFamily: "Inter_700Bold", fontSize: 18, color: SEA.white, textAlign: "center", marginBottom: 6, letterSpacing: 0.5 },
  tagline: { fontFamily: "Inter_400Regular", fontSize: 13, color: "rgba(255,255,255,0.7)", textAlign: "center" },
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
  loginBtn: {
    backgroundColor: SEA.navy,
    borderRadius: 12,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 20,
  },
  loginBtnPressed: { opacity: 0.85 },
  loginBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: SEA.white },
  registerLink: { alignItems: "center", marginTop: 20 },
  registerLinkText: { fontFamily: "Inter_400Regular", fontSize: 14, color: SEA.textSecondary },
  registerLinkBold: { fontFamily: "Inter_600SemiBold", color: SEA.navyMid },
});
