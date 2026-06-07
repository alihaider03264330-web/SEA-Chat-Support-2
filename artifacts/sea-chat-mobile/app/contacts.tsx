import { Feather } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { onValue, ref } from "firebase/database";
import { collection, getDocs } from "firebase/firestore/lite";

import SEA from "@/constants/colors";
import { firestore, rtdb } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";

interface Contact {
  id: number;
  username: string;
  displayName: string;
}

interface PresenceData {
  online: boolean;
  lastSeen: number | null;
}

function formatLastSeen(ts: number | null): string {
  if (!ts) return "Last seen recently";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  const d = new Date(ts);
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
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

const ContactItem = React.memo(function ContactItem({
  contact,
  onPress,
  unreadCount,
  presence,
}: {
  contact: Contact;
  onPress: () => void;
  unreadCount: number;
  presence?: PresenceData | null;
}) {
  const hasUnread = unreadCount > 0;
  const isOnline = presence?.online ?? false;
  const statusText = isOnline
    ? "Online"
    : presence
      ? `Last seen ${formatLastSeen(presence.lastSeen)}`
      : null;

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.contactItem,
        hasUnread && styles.contactItemUnread,
        pressed && styles.contactItemPressed,
      ]}
    >
      <View style={styles.avatarWrap}>
        <View style={[styles.avatar, { backgroundColor: avatarColor(contact.id) }]}>
          <Text style={styles.avatarText}>{getInitials(contact.displayName)}</Text>
        </View>
        <View style={[styles.statusDot, { backgroundColor: isOnline ? "#4CAF50" : "#9E9E9E" }]} />
        {hasUnread && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{unreadCount > 99 ? "99+" : unreadCount}</Text>
          </View>
        )}
      </View>
      <View style={styles.contactInfo}>
        <Text style={[styles.contactName, hasUnread && styles.contactNameUnread]}>
          {contact.displayName}
        </Text>
        {statusText ? (
          <Text style={[styles.contactStatus, isOnline && styles.contactStatusOnline]}>
            {statusText}
          </Text>
        ) : (
          <Text style={styles.contactUsername}>@{contact.username}</Text>
        )}
      </View>
      {hasUnread ? (
        <View style={styles.newMsgTag}>
          <Text style={styles.newMsgTagText}>New</Text>
        </View>
      ) : (
        <Feather name="chevron-right" size={18} color={SEA.textLight} />
      )}
    </Pressable>
  );
});

export default function ContactsScreen() {
  const insets = useSafeAreaInsets();
  const { user, logout } = useAuth();
  const { unreadCounts, clearUnread } = useNotifications();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [menuVisible, setMenuVisible] = useState(false);
  const [presenceMap, setPresenceMap] = useState<Record<string, PresenceData>>({});

  const fetchContacts = useCallback(async () => {
    try {
      if (!user?.id) { setContacts([]); return; }
      const myId = Number(user.id);

      // Load assignments first; only users with an assignment to me are visible
      const assignSnap = await getDocs(collection(firestore, "contactAssignments"));
      const allowedIds = new Set<number>();
      assignSnap.forEach((d) => {
        const data = d.data() as { a?: number; b?: number };
        if (typeof data.a !== "number" || typeof data.b !== "number") return;
        if (data.a === myId) allowedIds.add(data.b);
        else if (data.b === myId) allowedIds.add(data.a);
      });

      const userSnap = await getDocs(collection(firestore, "users"));
      const all: Contact[] = [];
      userSnap.forEach((docSnap) => {
        const data = docSnap.data();
        const nid = data.numericId as number;
        if (nid === myId) return;
        if (!allowedIds.has(nid)) return;
        all.push({
          id: nid,
          username: data.username as string,
          displayName: data.displayName as string,
        });
      });
      setContacts(all);
      setError("");
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Error loading contacts");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user) {
      router.replace("/");
      return;
    }
    fetchContacts();
  }, [user?.id]);

  useEffect(() => {
    if (contacts.length === 0) return;
    const unsubs: (() => void)[] = [];
    for (const contact of contacts) {
      const presenceRef = ref(rtdb, `/presence/${contact.id}`);
      const unsub = onValue(presenceRef, (snap) => {
        const val = snap.val() as { online?: boolean; lastSeen?: number } | null;
        setPresenceMap((prev) => ({
          ...prev,
          [String(contact.id)]: val
            ? { online: !!val.online, lastSeen: val.lastSeen ?? null }
            : { online: false, lastSeen: null },
        }));
      });
      unsubs.push(unsub);
    }
    return () => { for (const u of unsubs) u(); };
  }, [contacts]);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchContacts();
  };

  const handleLogout = async () => {
    setMenuVisible(false);
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    await logout();
    router.replace("/");
  };

  const handleContactAdmin = async () => {
    setMenuVisible(false);
    const url = "https://wa.me/923264330790";
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert("Error", "Could not open the link. Please try again.");
    }
  };

  const handleContactPress = useCallback(async (contact: Contact) => {
    await Haptics.selectionAsync();
    clearUnread(String(contact.id));
    router.push({ pathname: "/chat/[userId]", params: { userId: contact.id, userName: contact.displayName } });
  }, [clearUnread]);

  const sortedContacts = useMemo(() =>
    [...contacts].sort((a, b) => {
      const ua = unreadCounts[String(a.id)] ?? 0;
      const ub = unreadCounts[String(b.id)] ?? 0;
      return ub - ua;
    }),
  [contacts, unreadCounts]);

  const renderContactItem = useCallback(({ item }: { item: Contact }) => (
    <ContactItem
      contact={item}
      onPress={() => handleContactPress(item)}
      unreadCount={unreadCounts[String(item.id)] ?? 0}
      presence={presenceMap[String(item.id)] ?? null}
    />
  ), [handleContactPress, unreadCounts, presenceMap]);

  const tapCountRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleTitleTap = () => {
    tapCountRef.current += 1;
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.push("/admin" as never);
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
            <Text style={styles.headerTitle}>SEA CHAT</Text>
            <Text style={styles.headerSubtitle}>
              {user?.displayName ?? user?.username ?? ""}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setMenuVisible(true)}
            style={styles.menuBtn}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Feather name="more-vertical" size={22} color="rgba(255,255,255,0.9)" />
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
            <Text style={styles.emptySubtitle}>An admin needs to assign contacts to you before you can chat.</Text>
          </View>
        ) : (
          <FlatList
            data={sortedContacts}
            keyExtractor={(item) => item.id.toString()}
            renderItem={renderContactItem}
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
            maxToRenderPerBatch={10}
            windowSize={5}
            removeClippedSubviews={true}
          />
        )}
      </View>

      <Modal
        visible={menuVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuVisible(false)}
        statusBarTranslucent
      >
        <Pressable style={styles.modalOverlay} onPress={() => setMenuVisible(false)}>
          <Pressable
            style={[styles.menuContainer, { top: insets.top + 60 }]}
            onPress={(e) => e.stopPropagation()}
          >
            <TouchableOpacity style={styles.menuItemFirst} onPress={handleContactAdmin} activeOpacity={0.7}>
              <Feather name="message-circle" size={18} color="#25D366" style={styles.menuIcon} />
              <View style={styles.menuItemContent}>
                <Text style={styles.menuItemText}>Contact Admin</Text>
                <Text style={styles.menuItemSubtext}>Chat on WhatsApp</Text>
              </View>
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            <TouchableOpacity style={styles.menuItemLast} onPress={handleLogout} activeOpacity={0.7}>
              <Feather name="log-out" size={18} color="#E53935" style={styles.menuIcon} />
              <Text style={[styles.menuItemText, styles.menuItemDanger]}>Log out</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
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
  menuBtn: {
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
  contactItemUnread: {
    backgroundColor: "#EEF2FF",
    borderLeftWidth: 3,
    borderLeftColor: SEA.navyMid,
  },
  contactItemPressed: { backgroundColor: SEA.inputBg },
  avatarWrap: {
    position: "relative",
    width: 50,
    height: 50,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { fontFamily: "Inter_700Bold", fontSize: 17, color: SEA.white },
  badge: {
    position: "absolute",
    top: -4,
    right: -4,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#E53935",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
    borderWidth: 2,
    borderColor: SEA.white,
  },
  badgeText: {
    fontFamily: "Inter_700Bold",
    fontSize: 10,
    color: SEA.white,
    lineHeight: 14,
  },
  statusDot: {
    position: "absolute",
    bottom: 1,
    right: 1,
    width: 13,
    height: 13,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: SEA.white,
  },
  contactInfo: { flex: 1 },
  contactName: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: SEA.textPrimary },
  contactNameUnread: { color: SEA.navy },
  contactUsername: { fontFamily: "Inter_400Regular", fontSize: 13, color: SEA.textSecondary, marginTop: 2 },
  contactStatus: { fontFamily: "Inter_400Regular", fontSize: 12, color: SEA.textSecondary, marginTop: 2 },
  contactStatusOnline: { color: "#4CAF50" },
  separator: { height: 1, backgroundColor: SEA.border, marginLeft: 80 },
  newMsgTag: {
    backgroundColor: SEA.navyMid,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  newMsgTagText: {
    fontFamily: "Inter_600SemiBold",
    fontSize: 11,
    color: SEA.white,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.25)",
  },
  menuContainer: {
    position: "absolute",
    right: 16,
    backgroundColor: SEA.white,
    borderRadius: 14,
    minWidth: 230,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 16,
    elevation: 12,
  },
  menuItemFirst: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
  },
  menuItemLast: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  menuItemContent: { flex: 1 },
  menuIcon: { marginRight: 14 },
  menuItemText: {
    fontFamily: "Inter_500Medium",
    fontSize: 15,
    color: SEA.textPrimary,
  },
  menuItemSubtext: {
    fontFamily: "Inter_400Regular",
    fontSize: 12,
    color: SEA.textSecondary,
    marginTop: 2,
  },
  menuItemDanger: {
    color: "#E53935",
  },
  menuDivider: {
    height: 1,
    backgroundColor: SEA.border,
    marginHorizontal: 16,
  },
});
