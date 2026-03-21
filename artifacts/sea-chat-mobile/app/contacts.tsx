import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import SEA from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";

interface Contact {
  id: number;
  username: string;
  displayName: string;
}

function getInitials(name: string) {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

const AVATAR_COLORS = [
  "#3949AB", "#00897B", "#E53935", "#7B1FA2", "#F4511E", "#039BE5", "#43A047",
];

function avatarColor(id: number) {
  return AVATAR_COLORS[id % AVATAR_COLORS.length];
}

function ContactItem({ contact, onPress }: { contact: Contact; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.contactItem, pressed && styles.contactItemPressed]}
    >
      <View style={[styles.avatar, { backgroundColor: avatarColor(contact.id) }]}>
        <Text style={styles.avatarText}>{getInitials(contact.displayName)}</Text>
      </View>
      <View style={styles.contactInfo}>
        <Text style={styles.contactName}>{contact.displayName}</Text>
        <Text style={styles.contactUsername}>@{contact.username}</Text>
      </View>
      <Feather name="chevron-right" size={18} color={SEA.textLight} />
    </Pressable>
  );
}

export default function ContactsScreen() {
  const insets = useSafeAreaInsets();
  const { user, token, logout, apiBase } = useAuth();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const fetchContacts = useCallback(async () => {
    try {
      const url = user?.username
        ? `${apiBase}/users?forUser=${encodeURIComponent(user.username)}`
        : `${apiBase}/users`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load contacts");
      const data = await res.json();
      const list = Array.isArray(data) ? data : (data.users ?? []);
      const others = (list as Contact[]).filter((u) => u.id !== user?.id);
      setContacts(others);
      setError("");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Error loading contacts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [apiBase, token, user?.id, user?.username]);

  useEffect(() => {
    if (!token) {
      router.replace("/");
      return;
    }
    fetchContacts();
  }, [token]);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchContacts();
  };

  const handleLogout = async () => {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    await logout();
    router.replace("/");
  };

  const handleContactPress = async (contact: Contact) => {
    await Haptics.selectionAsync();
    router.push({ pathname: "/chat/[userId]", params: { userId: contact.id, userName: contact.displayName } });
  };

  const tapCountRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleTitleTap = () => {
    tapCountRef.current += 1;
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.push("/admin/index");
    } else {
      tapTimerRef.current = setTimeout(() => { tapCountRef.current = 0; }, 2000);
    }
  };

  return (
    <View style={styles.container}>
      <LinearGradient
        colors={[SEA.navy, SEA.navyMid]}
        style={[styles.header, { paddingTop: insets.top + 16 }]}
      >
        <View style={styles.headerRow}>
          <Pressable onPress={handleTitleTap}>
            <Text style={styles.headerTitle}>SEA Chat</Text>
            <Text style={styles.headerSubtitle}>
              {user?.displayName ?? user?.username ?? ""}
            </Text>
          </Pressable>
          <Pressable onPress={handleLogout} style={styles.logoutBtn}>
            <Feather name="log-out" size={20} color="rgba(255,255,255,0.8)" />
          </Pressable>
        </View>
        <Text style={styles.headerTagline}>Secrets Of Success, Wide Open</Text>
      </LinearGradient>

      <View style={styles.body}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator color={SEA.navyMid} size="large" />
          </View>
        ) : error ? (
          <View style={styles.center}>
            <Feather name="wifi-off" size={40} color={SEA.textLight} />
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={fetchContacts} style={styles.retryBtn}>
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        ) : contacts.length === 0 ? (
          <View style={styles.center}>
            <Feather name="users" size={48} color={SEA.textLight} />
            <Text style={styles.emptyTitle}>No contacts yet</Text>
            <Text style={styles.emptySubtitle}>Register more users to start chatting</Text>
          </View>
        ) : (
          <FlatList
            data={contacts}
            keyExtractor={(item) => item.id.toString()}
            renderItem={({ item }) => (
              <ContactItem contact={item} onPress={() => handleContactPress(item)} />
            )}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                tintColor={SEA.navyMid}
                colors={[SEA.navyMid]}
              />
            }
            ItemSeparatorComponent={() => <View style={styles.separator} />}
            contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: SEA.offWhite },
  header: { paddingHorizontal: 20, paddingBottom: 20 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  headerTitle: { fontFamily: "Inter_700Bold", fontSize: 26, color: SEA.white },
  headerSubtitle: { fontFamily: "Inter_400Regular", fontSize: 13, color: "rgba(255,255,255,0.75)" },
  headerTagline: { fontFamily: "Inter_400Regular", fontSize: 11, color: "rgba(255,255,255,0.5)", letterSpacing: 0.5 },
  logoutBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  body: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, paddingHorizontal: 32 },
  errorText: { fontFamily: "Inter_400Regular", fontSize: 15, color: SEA.textSecondary, textAlign: "center" },
  emptyTitle: { fontFamily: "Inter_600SemiBold", fontSize: 18, color: SEA.textPrimary },
  emptySubtitle: { fontFamily: "Inter_400Regular", fontSize: 14, color: SEA.textSecondary, textAlign: "center" },
  retryBtn: {
    paddingHorizontal: 24,
    paddingVertical: 10,
    backgroundColor: SEA.navy,
    borderRadius: 10,
    marginTop: 4,
  },
  retryText: { fontFamily: "Inter_600SemiBold", fontSize: 14, color: SEA.white },
  contactItem: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEA.white,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 14,
  },
  contactItemPressed: { backgroundColor: SEA.inputBg },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { fontFamily: "Inter_700Bold", fontSize: 17, color: SEA.white },
  contactInfo: { flex: 1 },
  contactName: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: SEA.textPrimary },
  contactUsername: { fontFamily: "Inter_400Regular", fontSize: 13, color: SEA.textSecondary, marginTop: 2 },
  separator: { height: 1, backgroundColor: SEA.border, marginLeft: 80 },
});
