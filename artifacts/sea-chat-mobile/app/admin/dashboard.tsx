import { Feather } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { initializeApp, getApp, getApps, deleteApp } from "firebase/app";
import { getAuth, createUserWithEmailAndPassword, deleteUser, signOut as authSignOut } from "firebase/auth";
import { get, ref, remove } from "firebase/database";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
} from "firebase/firestore/lite";

import { firebaseAuth, firestore, rtdb, getChatId, uidToNumericId } from "@/lib/firebase";

type TabKey = "users" | "conversations" | "messages" | "contacts";

interface Assignment { id: string; a: number; b: number; }

interface User { id: number; uid: string; username: string; displayName: string; role: string; createdAt: string; }
interface Message { id: string; sender: string; receiver: string; message: string; type: string; fileName?: string; timestamp: string; }
interface Convo { user1: string; user2: string; chatId: string; lastMessage: string; lastTime: string; count: number; }

const IMAGE_EXTS = ["jpg", "jpeg", "png", "gif", "webp", "heic"];
const VIDEO_EXTS = ["mp4", "mov", "avi", "mkv", "m4v", "3gp"];

function toFirebaseEmail(username: string): string {
  return `${username.toLowerCase().replace(/[^a-z0-9]/g, "")}@sea.chatsupport.app`;
}

async function downloadMedia(url: string, fileName: string) {
  try {
    if (!url || !url.startsWith("http")) {
      Alert.alert("Unavailable", "This media is no longer available.");
      return;
    }
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "bin";
    const isMedia = IMAGE_EXTS.includes(ext) || VIDEO_EXTS.includes(ext);
    if (!isMedia) {
      await Linking.openURL(url);
      return;
    }
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) { Alert.alert("Error", "Storage not available."); return; }
    const localPath = `${cacheDir}admin_${Date.now()}.${ext}`;
    const result = await FileSystem.downloadAsync(url, localPath);
    if (result.status !== 200) throw new Error(`Server returned ${result.status}`);
    const perm = await MediaLibrary.requestPermissionsAsync();
    if (perm.status !== "granted") {
      Alert.alert("Permission Denied", "Cannot save to gallery without permission.");
      return;
    }
    const asset = await MediaLibrary.createAssetAsync(result.uri);
    await MediaLibrary.createAlbumAsync("SEA Chat", asset, false);
    Alert.alert("Saved", `${fileName} saved to gallery.`);
  } catch (err) {
    Alert.alert("Error", err instanceof Error ? err.message : "Could not download the file.");
  }
}

const ROLE_COLORS: Record<string, string> = { admin: "#7c3aed", superadmin: "#7c3aed", tutor: "#0891b2", student: "#059669" };
const AVATAR_PALETTE = ["#7c3aed","#0891b2","#059669","#b45309","#be185d","#1d4ed8","#b91c1c","#0f766e","#6d28d9","#c2410c"];

function getAvatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

function getInitialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function UserAvatar({ id, name, size = 36 }: { id: string; name: string; size?: number }) {
  const bg = getAvatarColor(id);
  const initials = getInitialsFromName(name || id);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontFamily: "Inter_700Bold", fontSize: size * 0.38, lineHeight: size * 0.38 + 2 }}>{initials}</Text>
    </View>
  );
}

async function createFirebaseUser(username: string, displayName: string, password: string, role: string): Promise<void> {
  const primary = getApp();
  const secondaryName = `admin-create-${Date.now()}`;
  const secondary = initializeApp(primary.options, secondaryName);
  const secondaryAuth = getAuth(secondary);
  let createdUid: string | null = null;
  let firestoreWritten = false;
  try {
    const email = toFirebaseEmail(username);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    createdUid = cred.user.uid;
    const numericId = uidToNumericId(createdUid);
    await setDoc(doc(firestore, "users", createdUid), {
      uid: createdUid,
      numericId,
      username: username.trim(),
      displayName: displayName.trim(),
      role,
      createdAt: new Date().toISOString(),
    });
    firestoreWritten = true;
    await authSignOut(secondaryAuth);
  } catch (err) {
    if (createdUid && !firestoreWritten && secondaryAuth.currentUser) {
      try { await deleteUser(secondaryAuth.currentUser); } catch {}
    }
    throw err;
  } finally {
    if (getApps().some(a => a.name === secondaryName)) {
      try { await deleteApp(secondary); } catch {}
    }
  }
}

async function loadAllUsers(): Promise<User[]> {
  const snap = await getDocs(collection(firestore, "users"));
  const out: User[] = [];
  snap.forEach((d) => {
    const data = d.data() as any;
    out.push({
      id: data.numericId ?? 0,
      uid: data.uid ?? d.id,
      username: data.username ?? "",
      displayName: data.displayName ?? "",
      role: data.role ?? "student",
      createdAt: data.createdAt ?? "",
    });
  });
  return out.sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));
}

async function loadAllConversations(): Promise<Convo[]> {
  const snap = await get(ref(rtdb, "/chats"));
  if (!snap.exists()) return [];
  const chats = snap.val() as Record<string, { messages?: Record<string, any> }>;
  const out: Convo[] = [];
  for (const [chatId, chat] of Object.entries(chats)) {
    const msgs = chat.messages || {};
    const entries = Object.entries(msgs);
    if (entries.length === 0) continue;
    entries.sort(([, a], [, b]) => {
      const ta = new Date((a as any).timestamp || 0).getTime();
      const tb = new Date((b as any).timestamp || 0).getTime();
      return tb - ta;
    });
    const [, latest] = entries[0];
    const l = latest as any;
    const parts = chatId.split("_");
    const user1 = parts[0] ?? "";
    const user2 = parts[1] ?? "";
    const preview = l.type === "text" ? (l.message ?? "") : `[${l.type ?? "media"}]`;
    out.push({
      user1, user2, chatId,
      lastMessage: preview,
      lastTime: l.timestamp ?? "",
      count: entries.length,
    });
  }
  return out.sort((a, b) => new Date(b.lastTime).getTime() - new Date(a.lastTime).getTime());
}

async function loadMessagesForConvo(user1: string, user2: string): Promise<Message[]> {
  const chatId = getChatId(user1, user2);
  const snap = await get(ref(rtdb, `/chats/${chatId}/messages`));
  if (!snap.exists()) return [];
  const data = snap.val() as Record<string, any>;
  const out: Message[] = Object.entries(data).map(([key, m]) => ({
    id: key,
    sender: String(m.sender ?? ""),
    receiver: String(m.receiver ?? ""),
    message: String(m.message ?? ""),
    type: String(m.type ?? "text"),
    fileName: m.fileName ?? undefined,
    timestamp: String(m.timestamp ?? ""),
  }));
  return out.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export default function AdminDashboard() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<TabKey>("users");
  const [adminUser, setAdminUser] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [convos, setConvos] = useState<Convo[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedConvo, setSelectedConvo] = useState<Convo | null>(null);
  const [loading, setLoading] = useState(false);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", displayName: "", password: "", role: "student" });
  const [authChecked, setAuthChecked] = useState(false);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selectedContactUser, setSelectedContactUser] = useState<User | null>(null);
  const [showPickPartner, setShowPickPartner] = useState(false);
  const [contactRoleFilter, setContactRoleFilter] = useState<"tutor" | "student" | "all">("tutor");

  useEffect(() => {
    AsyncStorage.getItem("sea_admin_user").then(u => { if (u) setAdminUser(u); });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const current = firebaseAuth.currentUser;
      if (!current) {
        await AsyncStorage.removeItem("sea_admin_token");
        await AsyncStorage.removeItem("sea_admin_user");
        if (!cancelled) router.replace("/admin");
        return;
      }
      try {
        const snap = await getDoc(doc(firestore, "users", current.uid));
        const role = snap.exists() ? (snap.data().role as string) : "";
        if (role !== "admin" && role !== "superadmin") {
          await authSignOut(firebaseAuth);
          await AsyncStorage.removeItem("sea_admin_token");
          await AsyncStorage.removeItem("sea_admin_user");
          if (!cancelled) router.replace("/admin");
          return;
        }
        if (!cancelled) setAuthChecked(true);
      } catch {
        await authSignOut(firebaseAuth).catch(() => {});
        if (!cancelled) router.replace("/admin");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const displayNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      map.set(String(u.id), u.displayName);
      map.set(u.username, u.displayName);
    }
    return map;
  }, [users]);

  const getDN = (id: string) => displayNameMap.get(id) || id;

  const load = useCallback(async () => {
    if (!authChecked) return;
    setLoading(true);
    try {
      const allUsers = await loadAllUsers();
      setUsers(allUsers);
      if (tab === "conversations") {
        setConvos(await loadAllConversations());
      } else if (tab === "messages" && selectedConvo) {
        setMessages(await loadMessagesForConvo(selectedConvo.user1, selectedConvo.user2));
      } else if (tab === "contacts") {
        const aSnap = await getDocs(collection(firestore, "contactAssignments"));
        const out: Assignment[] = [];
        aSnap.forEach((d) => {
          const data = d.data() as { a?: number; b?: number };
          if (typeof data.a === "number" && typeof data.b === "number") {
            out.push({ id: d.id, a: data.a, b: data.b });
          }
        });
        setAssignments(out);
      }
    } catch (e: unknown) {
      Alert.alert("Error", e instanceof Error ? e.message : "Something went wrong");
    } finally { setLoading(false); }
  }, [tab, selectedConvo]);

  useEffect(() => { if (authChecked) load(); }, [load, authChecked]);

  async function handleLogout() {
    try { await authSignOut(firebaseAuth); } catch {}
    await AsyncStorage.removeItem("sea_admin_token");
    await AsyncStorage.removeItem("sea_admin_user");
    router.replace("/");
  }

  async function handleCreateUser() {
    if (!newUser.username || !newUser.displayName || !newUser.password) {
      Alert.alert("Error", "All fields required"); return;
    }
    if (newUser.password.length < 6) {
      Alert.alert("Error", "Password must be at least 6 characters"); return;
    }
    try {
      await createFirebaseUser(newUser.username, newUser.displayName, newUser.password, newUser.role);
      setShowAddUser(false);
      setNewUser({ username: "", displayName: "", password: "", role: "student" });
      load();
    } catch (e: unknown) {
      const code = (e as any)?.code ?? "";
      if (code === "auth/email-already-in-use") {
        Alert.alert("Error", "A user with that username already exists.");
      } else {
        Alert.alert("Error", e instanceof Error ? e.message : "Failed to create user");
      }
    }
  }

  async function handleDeleteUser(u: User) {
    Alert.alert(
      "Delete User",
      `Permanently remove ${u.displayName}?\n\nThis deletes:\n• Their profile\n• All chats they're part of\n• All contact assignments\n• Their presence\n\nNote: The Firebase Auth login account must be removed manually from the Firebase Console.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: async () => {
          try {
            // 1. Remove all contactAssignments involving this user
            const asnSnap = await getDocs(collection(firestore, "contactAssignments"));
            const asnDeletes: Promise<void>[] = [];
            asnSnap.forEach((d) => {
              const data = d.data() as { a?: number; b?: number };
              if (data.a === u.id || data.b === u.id) {
                asnDeletes.push(deleteDoc(doc(firestore, "contactAssignments", d.id)));
              }
            });
            await Promise.all(asnDeletes);

            // 2. Remove all chats this user is part of
            const chatsSnap = await get(ref(rtdb, "/chats"));
            if (chatsSnap.exists()) {
              const chats = chatsSnap.val() as Record<string, unknown>;
              const idStr = String(u.id);
              const chatDeletes: Promise<void>[] = [];
              for (const chatId of Object.keys(chats)) {
                const parts = chatId.split("_");
                if (parts[0] === idStr || parts[1] === idStr) {
                  chatDeletes.push(remove(ref(rtdb, `/chats/${chatId}`)));
                }
              }
              await Promise.all(chatDeletes);
            }

            // 3. Remove presence
            await remove(ref(rtdb, `/presence/${u.id}`)).catch(() => {});

            // 4. Finally, remove the Firestore user profile
            await deleteDoc(doc(firestore, "users", u.uid));

            load();
          } catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
        }},
      ],
    );
  }

  async function handleDeleteMessage(msg: Message) {
    if (!selectedConvo) return;
    Alert.alert("Delete Message", "Remove this message?", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
        try {
          await remove(ref(rtdb, `/chats/${selectedConvo.chatId}/messages/${msg.id}`));
          setMessages(prev => prev.filter(m => m.id !== msg.id));
        }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  async function handleDeleteConversation(convo: Convo) {
    const name1 = getDN(convo.user1);
    const name2 = getDN(convo.user2);
    Alert.alert("Delete Conversation", `Delete all messages between ${name1} and ${name2}?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete All", style: "destructive", onPress: async () => {
        try {
          await remove(ref(rtdb, `/chats/${convo.chatId}`));
          load();
        }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  async function handleDeleteAllMessages() {
    if (!selectedConvo) return;
    Alert.alert("Delete All Messages", `Delete all ${messages.length} messages in this conversation?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete All", style: "destructive", onPress: async () => {
        try {
          await remove(ref(rtdb, `/chats/${selectedConvo.chatId}`));
          setMessages([]);
        }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  const students = users.filter(u => u.role === "student");
  const tutors = users.filter(u => u.role === "tutor");

  const tabs: { key: TabKey; icon: string; label: string }[] = [
    { key: "users", icon: "users", label: "Users" },
    { key: "contacts", icon: "user-check", label: "Assign" },
    { key: "conversations", icon: "message-square", label: "Chats" },
    { key: "messages", icon: "mail", label: "Messages" },
  ];

  function assignmentDocId(x: number, y: number): string {
    const lo = Math.min(x, y);
    const hi = Math.max(x, y);
    return `${lo}_${hi}`;
  }

  async function handleAddAssignment(partner: User) {
    if (!selectedContactUser) return;
    const a = Math.min(selectedContactUser.id, partner.id);
    const b = Math.max(selectedContactUser.id, partner.id);
    if (a === b) { Alert.alert("Error", "Cannot assign a user to themselves."); return; }
    const id = assignmentDocId(a, b);
    try {
      await setDoc(doc(firestore, "contactAssignments", id), {
        a,
        b,
        aUid: selectedContactUser.id === a ? selectedContactUser.uid : partner.uid,
        bUid: selectedContactUser.id === b ? selectedContactUser.uid : partner.uid,
        aRole: selectedContactUser.id === a ? selectedContactUser.role : partner.role,
        bRole: selectedContactUser.id === b ? selectedContactUser.role : partner.role,
        createdAt: new Date().toISOString(),
      });
      setAssignments(prev => prev.some(x => x.id === id) ? prev : [...prev, { id, a, b }]);
      // Keep modal open so admin can add MORE students/tutors in one go (true many-to-many flow).
    } catch (e: unknown) {
      Alert.alert("Error", e instanceof Error ? e.message : "Failed to assign");
    }
  }

  async function handleRemoveAssignment(asn: Assignment) {
    Alert.alert("Remove Contact", "Unassign these two users? They will no longer see each other in their contact list.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: async () => {
        try {
          await deleteDoc(doc(firestore, "contactAssignments", asn.id));
          setAssignments(prev => prev.filter(x => x.id !== asn.id));
        } catch (e: unknown) {
          Alert.alert("Error", e instanceof Error ? e.message : "Failed to remove");
        }
      }},
    ]);
  }

  const userById = useMemo(() => {
    const m = new Map<number, User>();
    for (const u of users) m.set(u.id, u);
    return m;
  }, [users]);

  const selectedUserAssignments = useMemo(() => {
    if (!selectedContactUser) return [] as Assignment[];
    return assignments.filter(x => x.a === selectedContactUser.id || x.b === selectedContactUser.id);
  }, [assignments, selectedContactUser]);

  const linkedIdsForSelected = useMemo(() => {
    const ids = new Set<number>();
    if (!selectedContactUser) return ids;
    for (const a of selectedUserAssignments) {
      ids.add(a.a === selectedContactUser.id ? a.b : a.a);
    }
    return ids;
  }, [selectedContactUser, selectedUserAssignments]);

  // Show ALL other users in the picker (never returns an unhelpful empty list).
  // Opposite-role users are prioritized at the top; already-linked users are
  // hidden by default but admin can include them via the "Show all" toggle.
  const [pickerShowAll, setPickerShowAll] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");

  const partnerCandidates = useMemo(() => {
    if (!selectedContactUser) return [] as User[];
    const oppositeRole =
      selectedContactUser.role === "tutor" ? "student"
      : selectedContactUser.role === "student" ? "tutor"
      : null;
    const q = pickerSearch.trim().toLowerCase();
    const filtered = users.filter(u => {
      if (u.id === selectedContactUser.id) return false;
      if (u.uid === selectedContactUser.uid) return false;
      if (!pickerShowAll && linkedIdsForSelected.has(u.id)) return false;
      if (q) {
        const hay = `${u.displayName} ${u.username} ${u.role}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Stable sort: opposite-role first, then by name
    filtered.sort((a, b) => {
      const ap = oppositeRole ? (a.role === oppositeRole ? 0 : 1) : 0;
      const bp = oppositeRole ? (b.role === oppositeRole ? 0 : 1) : 0;
      if (ap !== bp) return ap - bp;
      return (a.displayName || "").localeCompare(b.displayName || "");
    });
    return filtered;
  }, [users, selectedContactUser, linkedIdsForSelected, pickerShowAll, pickerSearch]);

  const renderMessage = useCallback(({ item: msg }: { item: Message }) => {
    const isHttpMedia = msg.message.startsWith("http");
    const mediaUrl = msg.message;
    const mediaFileName = msg.fileName || msg.message.split("/").pop() || "file";
    // Bubble alignment: user1 on the left, user2 on the right (deterministic)
    const isRight = selectedConvo ? msg.sender === selectedConvo.user2 : false;
    const bubbleColor = isRight ? "#1e40af" : "#1e293b";
    const bubbleAlign = isRight ? "flex-end" : "flex-start";
    const senderName = getDN(msg.sender);

    return (
      <View style={{ flexDirection: "row", justifyContent: bubbleAlign, marginBottom: 10, paddingHorizontal: 4 }}>
        {!isRight && (
          <View style={{ marginRight: 8, paddingTop: 2 }}>
            <UserAvatar id={msg.sender} name={senderName} size={30} />
          </View>
        )}
        <View style={{ maxWidth: "78%" }}>
          <View style={[styles.bubble, { backgroundColor: bubbleColor, borderTopLeftRadius: isRight ? 14 : 4, borderTopRightRadius: isRight ? 4 : 14 }]}>
            <Text style={[styles.bubbleSender, { color: isRight ? "#bfdbfe" : "#60a5fa" }]}>{senderName}</Text>
            {msg.type === "image" && isHttpMedia ? (
              <View>
                <Pressable onPress={() => Linking.openURL(mediaUrl)}>
                  <Image source={{ uri: mediaUrl }} style={styles.bubbleImage} resizeMode="cover" />
                </Pressable>
                <Pressable style={styles.bubbleMediaBtn} onPress={() => downloadMedia(mediaUrl, mediaFileName)}>
                  <Feather name="download" size={12} color="#fff" />
                  <Text style={styles.bubbleMediaBtnText}>Download</Text>
                </Pressable>
              </View>
            ) : msg.type === "voice" && isHttpMedia ? (
              <View>
                <Pressable style={styles.bubbleMediaRow} onPress={() => Linking.openURL(mediaUrl).catch(() => {})}>
                  <Feather name="mic" size={16} color="#fff" />
                  <Text style={styles.bubbleMediaText}>Voice Note · Tap to play</Text>
                </Pressable>
                <Pressable style={styles.bubbleMediaBtn} onPress={() => downloadMedia(mediaUrl, mediaFileName)}>
                  <Feather name="download" size={12} color="#fff" />
                  <Text style={styles.bubbleMediaBtnText}>Download Audio</Text>
                </Pressable>
              </View>
            ) : msg.type === "video" && isHttpMedia ? (
              <View>
                <Pressable style={styles.bubbleMediaRow} onPress={() => Linking.openURL(mediaUrl).catch(() => {})}>
                  <Feather name="video" size={16} color="#fff" />
                  <Text style={[styles.bubbleMediaText, { flex: 1 }]} numberOfLines={1}>{mediaFileName}</Text>
                </Pressable>
                <Pressable style={styles.bubbleMediaBtn} onPress={() => downloadMedia(mediaUrl, mediaFileName)}>
                  <Feather name="download" size={12} color="#fff" />
                  <Text style={styles.bubbleMediaBtnText}>Download Video</Text>
                </Pressable>
              </View>
            ) : msg.type === "pdf" && isHttpMedia ? (
              <View>
                <Pressable style={styles.bubbleMediaRow} onPress={() => Linking.openURL(mediaUrl).catch(() => {})}>
                  <Feather name="file-text" size={16} color="#fff" />
                  <Text style={[styles.bubbleMediaText, { flex: 1 }]} numberOfLines={1}>{msg.fileName || "Document"}</Text>
                </Pressable>
                <Pressable style={styles.bubbleMediaBtn} onPress={() => downloadMedia(mediaUrl, msg.fileName || "document.pdf")}>
                  <Feather name="download" size={12} color="#fff" />
                  <Text style={styles.bubbleMediaBtnText}>Download PDF</Text>
                </Pressable>
              </View>
            ) : msg.type !== "text" ? (
              <Text style={[styles.bubbleText, { fontStyle: "italic", opacity: 0.7 }]}>[{msg.type} — media unavailable]</Text>
            ) : (
              <Text style={styles.bubbleText}>{msg.message}</Text>
            )}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4, justifyContent: isRight ? "flex-end" : "flex-start" }}>
            <Text style={styles.bubbleTime}>{msg.timestamp ? new Date(msg.timestamp).toLocaleString() : ""}</Text>
            <Pressable onPress={() => handleDeleteMessage(msg)} hitSlop={8}>
              <Feather name="trash-2" size={13} color="#f87171" />
            </Pressable>
          </View>
        </View>
        {isRight && (
          <View style={{ marginLeft: 8, paddingTop: 2 }}>
            <UserAvatar id={msg.sender} name={senderName} size={30} />
          </View>
        )}
      </View>
    );
  }, [displayNameMap, selectedConvo]);

  if (!authChecked) {
    return (
      <View style={[styles.container, { paddingTop: insets.top, justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator color="#60a5fa" size="large" />
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: 0 }]}>
      <LinearGradient
        colors={["#0b1e3d", "#1e3a8a", "#1e40af"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: insets.top + 14 }]}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={styles.headerLogo}>
              <Feather name="shield" size={20} color="#bfdbfe" />
            </View>
            <View>
              <Text style={styles.headerTitle}>SEA Admin Console</Text>
              <Text style={styles.headerSub}>@{adminUser || "admin"}</Text>
            </View>
          </View>
          <Pressable onPress={handleLogout} style={styles.logoutBtn}>
            <Feather name="log-out" size={18} color="#e2e8f0" />
          </Pressable>
        </View>
      </LinearGradient>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.statsRow} contentContainerStyle={{ gap: 10, paddingHorizontal: 16 }}>
        {[
          { label: "Users", value: users.length, color: "#3b82f6", icon: "users" },
          { label: "Students", value: students.length, color: "#059669", icon: "user" },
          { label: "Tutors", value: tutors.length, color: "#0891b2", icon: "book-open" },
          { label: "Chats", value: convos.length, color: "#7c3aed", icon: "message-square" },
        ].map(s => (
          <View key={s.label} style={[styles.statCard, { borderLeftColor: s.color }]}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Feather name={s.icon as never} size={14} color={s.color} />
              <Text style={[styles.statNum, { color: s.color }]}>{s.value}</Text>
            </View>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </ScrollView>

      <View style={styles.tabBar}>
        {tabs.map(t => (
          <Pressable key={t.key} onPress={() => setTab(t.key)} style={[styles.tabItem, tab === t.key && styles.tabItemActive]}>
            <Feather name={t.icon as never} size={16} color={tab === t.key ? "#60a5fa" : "#64748b"} />
            <Text style={[styles.tabLabel, tab === t.key && styles.tabLabelActive]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color="#60a5fa" size="large" /></View>
      ) : (
        <ScrollView style={styles.content} contentContainerStyle={{ paddingBottom: 32 }}>

          {tab === "users" && (
            <View>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>All Users ({users.length})</Text>
                <Pressable style={styles.addBtn} onPress={() => setShowAddUser(true)}>
                  <Feather name="plus" size={14} color="#fff" />
                  <Text style={styles.addBtnText}>Add</Text>
                </Pressable>
              </View>
              {users.map(u => (
                <View key={u.uid} style={styles.card}>
                  <View style={{ marginRight: 12 }}>
                    <UserAvatar id={String(u.id)} name={u.displayName} size={42} />
                    <View style={{ position: "absolute", bottom: -2, right: -2, width: 14, height: 14, borderRadius: 7, backgroundColor: ROLE_COLORS[u.role] || "#475569", borderWidth: 2, borderColor: "#1e293b" }} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{u.displayName}</Text>
                    <Text style={styles.cardSub}>@{u.username}</Text>
                    <View style={[styles.roleBadge, { backgroundColor: ROLE_COLORS[u.role] || "#475569" }]}>
                      <Text style={styles.roleBadgeText}>{u.role.toUpperCase()}</Text>
                    </View>
                  </View>
                  <Pressable onPress={() => handleDeleteUser(u)} style={styles.deleteBtn}>
                    <Feather name="trash-2" size={16} color="#f87171" />
                  </Pressable>
                </View>
              ))}
              {users.length === 0 && <Text style={styles.emptyText}>No users yet.</Text>}
            </View>
          )}

          {tab === "contacts" && (
            <View>
              {!selectedContactUser ? (
                <>
                  <Text style={[styles.sectionTitle, { marginBottom: 4 }]}>Manage chat assignments</Text>
                  <Text style={styles.hint}>Pick a tutor to assign students. Only assigned pairs can chat.</Text>
                  <View style={styles.filterRow}>
                    {(["tutor", "student", "all"] as const).map(rf => {
                      const active = contactRoleFilter === rf;
                      return (
                        <Pressable key={rf} onPress={() => setContactRoleFilter(rf)} style={[styles.filterChip, active && styles.filterChipActive]}>
                          <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                            {rf === "tutor" ? "Tutors" : rf === "student" ? "Students" : "All users"}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {users
                    .filter(u => contactRoleFilter === "all" ? true : u.role === contactRoleFilter)
                    .map(u => {
                      const count = assignments.filter(x => x.a === u.id || x.b === u.id).length;
                      const assignLabel =
                        u.role === "tutor" ? `${count} student${count === 1 ? "" : "s"}`
                        : u.role === "student" ? `${count} tutor${count === 1 ? "" : "s"}`
                        : `${count} contact${count === 1 ? "" : "s"}`;
                      return (
                        <Pressable key={u.uid} style={styles.card} onPress={() => setSelectedContactUser(u)}>
                          <View style={{ marginRight: 12 }}>
                            <UserAvatar id={String(u.id)} name={u.displayName} size={42} />
                            <View style={{ position: "absolute", bottom: -2, right: -2, width: 14, height: 14, borderRadius: 7, backgroundColor: ROLE_COLORS[u.role] || "#475569", borderWidth: 2, borderColor: "#1e293b" }} />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.cardTitle}>{u.displayName}</Text>
                            <Text style={styles.cardSub}>@{u.username} · {assignLabel}</Text>
                          </View>
                          <Feather name="chevron-right" size={18} color="#60a5fa" />
                        </Pressable>
                      );
                    })}
                  {users.filter(u => contactRoleFilter === "all" ? true : u.role === contactRoleFilter).length === 0 && (
                    <Text style={styles.emptyText}>
                      No {contactRoleFilter === "all" ? "users" : `${contactRoleFilter}s`} yet. Add one from the Users tab.
                    </Text>
                  )}
                </>
              ) : (
                <>
                  <View style={styles.sectionHeader}>
                    <Pressable onPress={() => setSelectedContactUser(null)} style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                      <Feather name="arrow-left" size={16} color="#60a5fa" />
                      <Text style={styles.sectionTitle} numberOfLines={1}>
                        {selectedContactUser.displayName}
                        {selectedContactUser.role === "tutor" ? "'s students" : selectedContactUser.role === "student" ? "'s tutors" : "'s contacts"}
                        {" "}({selectedUserAssignments.length})
                      </Text>
                    </Pressable>
                    <Pressable style={styles.addBtn} onPress={() => setShowPickPartner(true)}>
                      <Feather name="plus" size={14} color="#fff" />
                      <Text style={styles.addBtnText}>
                        {selectedContactUser.role === "tutor" ? "Add Student" : selectedContactUser.role === "student" ? "Add Tutor" : "Assign"}
                      </Text>
                    </Pressable>
                  </View>
                  {selectedUserAssignments.length === 0 ? (
                    <Text style={styles.emptyText}>
                      {selectedContactUser.role === "tutor"
                        ? "No students assigned yet. Tap \"Add Student\" to assign one."
                        : selectedContactUser.role === "student"
                          ? "No tutors assigned yet. Tap \"Add Tutor\" to assign one."
                          : "No contacts assigned yet."}
                    </Text>
                  ) : (
                    selectedUserAssignments.map(asn => {
                      const partnerId = asn.a === selectedContactUser.id ? asn.b : asn.a;
                      const partner = userById.get(partnerId);
                      return (
                        <View key={asn.id} style={styles.card}>
                          <View style={{ marginRight: 12 }}>
                            <UserAvatar id={String(partnerId)} name={partner?.displayName ?? String(partnerId)} size={38} />
                            {partner && (
                              <View style={{ position: "absolute", bottom: -2, right: -2, width: 12, height: 12, borderRadius: 6, backgroundColor: ROLE_COLORS[partner.role] || "#475569", borderWidth: 2, borderColor: "#1e293b" }} />
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.cardTitle}>{partner?.displayName ?? `User #${partnerId}`}</Text>
                            <Text style={styles.cardSub}>
                              {partner ? `@${partner.username} · ${partner.role}` : "unknown user"}
                            </Text>
                          </View>
                          <Pressable onPress={() => handleRemoveAssignment(asn)} style={styles.deleteBtn}>
                            <Feather name="trash-2" size={16} color="#f87171" />
                          </Pressable>
                        </View>
                      );
                    })
                  )}
                </>
              )}
            </View>
          )}

          {tab === "conversations" && (
            <View>
              <Text style={[styles.sectionTitle, { marginBottom: 12 }]}>All Conversations ({convos.length})</Text>
              {convos.map((c) => (
                <View key={c.chatId} style={styles.card}>
                  <View style={{ width: 52, height: 42, marginRight: 12 }}>
                    <UserAvatar id={c.user1} name={getDN(c.user1)} size={32} />
                    <View style={{ position: "absolute", bottom: 0, right: 0, borderRadius: 16, borderWidth: 2, borderColor: "#1e293b" }}>
                      <UserAvatar id={c.user2} name={getDN(c.user2)} size={28} />
                    </View>
                  </View>
                  <Pressable style={{ flex: 1 }} onPress={() => { setSelectedConvo(c); setTab("messages"); }}>
                    <Text style={styles.cardTitle} numberOfLines={1}>
                      <Text style={{ color: "#60a5fa" }}>{getDN(c.user1)}</Text>
                      <Text style={{ color: "#94a3b8" }}> ↔ </Text>
                      <Text style={{ color: "#34d399" }}>{getDN(c.user2)}</Text>
                    </Text>
                    <Text style={styles.cardSub} numberOfLines={1}>{c.lastMessage}</Text>
                    <Text style={[styles.cardSub, { fontSize: 11, marginTop: 2 }]}>{c.count} messages</Text>
                  </Pressable>
                  <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                    <Pressable onPress={() => { setSelectedConvo(c); setTab("messages"); }} style={styles.viewBtn}>
                      <Feather name="chevron-right" size={18} color="#60a5fa" />
                    </Pressable>
                    <Pressable onPress={() => handleDeleteConversation(c)} style={styles.deleteBtn}>
                      <Feather name="trash-2" size={16} color="#f87171" />
                    </Pressable>
                  </View>
                </View>
              ))}
              {convos.length === 0 && <Text style={styles.emptyText}>No conversations yet.</Text>}
            </View>
          )}

          {tab === "messages" && (
            <View>
              {selectedConvo ? (
                <>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle} numberOfLines={1}>
                      {getDN(selectedConvo.user1)} ↔ {getDN(selectedConvo.user2)} ({messages.length})
                    </Text>
                    {messages.length > 0 && (
                      <Pressable style={[styles.addBtn, { backgroundColor: "#dc2626" }]} onPress={handleDeleteAllMessages}>
                        <Feather name="trash-2" size={14} color="#fff" />
                        <Text style={styles.addBtnText}>Delete All</Text>
                      </Pressable>
                    )}
                  </View>
                  <FlatList
                    data={messages}
                    keyExtractor={(m) => m.id}
                    renderItem={renderMessage}
                    scrollEnabled={false}
                  />
                </>
              ) : (
                <Text style={styles.emptyText}>Select a conversation from the Chats tab to view messages.</Text>
              )}
            </View>
          )}
        </ScrollView>
      )}

      <Modal
        visible={showPickPartner}
        animationType="slide"
        onRequestClose={() => { setShowPickPartner(false); setPickerSearch(""); setPickerShowAll(false); }}
      >
        <View style={[styles.container, { paddingTop: insets.top }]}>
          <LinearGradient
            colors={["#0b1e3d", "#1e3a8a", "#1e40af"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ paddingHorizontal: 16, paddingVertical: 14, flexDirection: "row", alignItems: "center", gap: 12 }}
          >
            <Pressable
              onPress={() => { setShowPickPartner(false); setPickerSearch(""); setPickerShowAll(false); }}
              style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" }}
            >
              <Feather name="arrow-left" size={20} color="#fff" />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: "Inter_700Bold", fontSize: 16, color: "#fff" }}>
                {selectedContactUser?.role === "tutor" ? "Assign students" : selectedContactUser?.role === "student" ? "Assign tutors" : "Assign contact"}
              </Text>
              <Text style={{ fontFamily: "Inter_400Regular", fontSize: 12, color: "rgba(255,255,255,0.7)", marginTop: 2 }} numberOfLines={1}>
                to {selectedContactUser?.displayName ?? ""}
              </Text>
            </View>
          </LinearGradient>

          <View style={{ paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8, flexDirection: "row", gap: 10, alignItems: "center" }}>
            <View style={{ flex: 1, flexDirection: "row", alignItems: "center", backgroundColor: "#1e293b", borderRadius: 10, borderWidth: 1, borderColor: "#334155", paddingHorizontal: 12 }}>
              <Feather name="search" size={16} color="#64748b" />
              <TextInput
                placeholder="Search by name, username, or role"
                placeholderTextColor="#64748b"
                value={pickerSearch}
                onChangeText={setPickerSearch}
                autoCapitalize="none"
                style={{ flex: 1, paddingVertical: 10, paddingHorizontal: 10, color: "#f1f5f9", fontFamily: "Inter_400Regular", fontSize: 14 }}
              />
              {pickerSearch ? (
                <Pressable onPress={() => setPickerSearch("")}>
                  <Feather name="x" size={16} color="#64748b" />
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={{ flexDirection: "row", gap: 8, paddingHorizontal: 14, paddingBottom: 10 }}>
            <Pressable
              onPress={() => setPickerShowAll(false)}
              style={[styles.filterChip, !pickerShowAll && styles.filterChipActive]}
            >
              <Text style={[styles.filterChipText, !pickerShowAll && styles.filterChipTextActive]}>Available</Text>
            </Pressable>
            <Pressable
              onPress={() => setPickerShowAll(true)}
              style={[styles.filterChip, pickerShowAll && styles.filterChipActive]}
            >
              <Text style={[styles.filterChipText, pickerShowAll && styles.filterChipTextActive]}>Show all users</Text>
            </Pressable>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, paddingTop: 4 }}>
            {partnerCandidates.length === 0 ? (
              <View style={{ paddingVertical: 60, alignItems: "center", gap: 10 }}>
                <Feather name="users" size={36} color="#475569" />
                <Text style={[styles.emptyText, { textAlign: "center" }]}>
                  {users.length <= 1
                    ? "No other users exist yet. Add users from the Users tab."
                    : pickerSearch
                      ? "No users match your search."
                      : pickerShowAll
                        ? "No other users available."
                        : "Everyone is already assigned. Tap \"Show all users\" to view them."}
                </Text>
              </View>
            ) : (
              partnerCandidates.map(p => {
                const alreadyLinked = linkedIdsForSelected.has(p.id);
                return (
                  <Pressable
                    key={p.uid}
                    style={[styles.card, alreadyLinked && { opacity: 0.55 }]}
                    onPress={() => {
                      if (alreadyLinked) {
                        Alert.alert("Already assigned", `${p.displayName} is already assigned to ${selectedContactUser?.displayName ?? "this user"}.`);
                        return;
                      }
                      handleAddAssignment(p);
                    }}
                  >
                    <View style={{ marginRight: 12 }}>
                      <UserAvatar id={String(p.id)} name={p.displayName} size={42} />
                      <View style={{ position: "absolute", bottom: -2, right: -2, width: 14, height: 14, borderRadius: 7, backgroundColor: ROLE_COLORS[p.role] || "#475569", borderWidth: 2, borderColor: "#1e293b" }} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>{p.displayName}</Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 }}>
                        <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: `${ROLE_COLORS[p.role] || "#475569"}22`, borderWidth: 1, borderColor: ROLE_COLORS[p.role] || "#475569" }}>
                          <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 10, color: ROLE_COLORS[p.role] || "#94a3b8", textTransform: "uppercase", letterSpacing: 0.4 }}>{p.role}</Text>
                        </View>
                        <Text style={styles.cardSub} numberOfLines={1}>@{p.username}</Text>
                      </View>
                    </View>
                    {alreadyLinked ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <Feather name="check-circle" size={16} color="#22c55e" />
                        <Text style={{ fontFamily: "Inter_600SemiBold", fontSize: 11, color: "#22c55e" }}>Assigned</Text>
                      </View>
                    ) : (
                      <Feather name="plus-circle" size={22} color="#60a5fa" />
                    )}
                  </Pressable>
                );
              })
            )}
          </ScrollView>

          <View style={{ flexDirection: "row", padding: 14, paddingBottom: insets.bottom + 14, borderTopWidth: 1, borderTopColor: "#1e293b" }}>
            <Pressable
              style={[styles.modalBtn, { backgroundColor: "#1e40af", flex: 1 }]}
              onPress={() => { setShowPickPartner(false); setPickerSearch(""); setPickerShowAll(false); }}
            >
              <Text style={styles.modalBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal visible={showAddUser} transparent animationType="fade" onRequestClose={() => setShowAddUser(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Add New User</Text>
            <TextInput style={styles.modalInput} placeholder="Username" placeholderTextColor="#64748b" autoCapitalize="none" value={newUser.username} onChangeText={t => setNewUser({ ...newUser, username: t })} />
            <TextInput style={styles.modalInput} placeholder="Display Name" placeholderTextColor="#64748b" value={newUser.displayName} onChangeText={t => setNewUser({ ...newUser, displayName: t })} />
            <TextInput style={styles.modalInput} placeholder="Password (min 6 chars)" placeholderTextColor="#64748b" secureTextEntry value={newUser.password} onChangeText={t => setNewUser({ ...newUser, password: t })} />
            <View style={styles.roleRow}>
              {["student", "tutor", "admin"].map(r => (
                <Pressable key={r} onPress={() => setNewUser({ ...newUser, role: r })} style={[styles.roleChip, newUser.role === r && { backgroundColor: ROLE_COLORS[r] }]}>
                  <Text style={[styles.roleChipText, newUser.role === r && { color: "#fff" }]}>{r}</Text>
                </Pressable>
              ))}
            </View>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 14 }}>
              <Pressable style={[styles.modalBtn, { backgroundColor: "#334155" }]} onPress={() => setShowAddUser(false)}>
                <Text style={styles.modalBtnText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.modalBtn, { backgroundColor: "#3b82f6" }]} onPress={handleCreateUser}>
                <Text style={styles.modalBtnText}>Create</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b1220" },
  header: { paddingHorizontal: 18, paddingBottom: 18, borderBottomLeftRadius: 22, borderBottomRightRadius: 22 },
  headerLogo: { width: 42, height: 42, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  headerTitle: { fontFamily: "Inter_700Bold", fontSize: 19, color: "#f8fafc", letterSpacing: 0.2 },
  headerSub: { fontFamily: "Inter_400Regular", fontSize: 12, color: "rgba(226,232,240,0.7)", marginTop: 2 },
  logoutBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.15)" },
  statsRow: { maxHeight: 88, marginTop: 14, marginBottom: 8 },
  statCard: { backgroundColor: "#1e293b", borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, borderLeftWidth: 3, minWidth: 100, borderWidth: 1, borderColor: "#243049" },
  statNum: { fontFamily: "Inter_700Bold", fontSize: 20 },
  statLabel: { fontFamily: "Inter_500Medium", fontSize: 11, color: "#94a3b8", marginTop: 4, textTransform: "uppercase", letterSpacing: 0.5 },
  tabBar: { flexDirection: "row", paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: "#1e293b", marginTop: 4 },
  filterRow: { flexDirection: "row", gap: 8, marginBottom: 14, marginTop: 4 },
  filterChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: "#1e293b", borderWidth: 1, borderColor: "#334155" },
  filterChipActive: { backgroundColor: "#1e40af", borderColor: "#3b82f6" },
  filterChipText: { fontFamily: "Inter_600SemiBold", fontSize: 12, color: "#94a3b8" },
  filterChipTextActive: { color: "#fff" },
  tabItem: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 12, borderBottomWidth: 2, borderBottomColor: "transparent" },
  tabItemActive: { borderBottomColor: "#60a5fa" },
  tabLabel: { fontFamily: "Inter_500Medium", fontSize: 13, color: "#64748b" },
  tabLabelActive: { color: "#60a5fa" },
  content: { flex: 1, paddingHorizontal: 16, paddingTop: 12 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  sectionTitle: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: "#cbd5e1", flex: 1 },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#3b82f6", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  addBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 12, color: "#fff" },
  hint: { fontFamily: "Inter_400Regular", fontSize: 12, color: "#64748b", marginBottom: 10 },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: "#1e293b", borderRadius: 12, padding: 12, marginBottom: 8 },
  cardTitle: { fontFamily: "Inter_600SemiBold", fontSize: 14, color: "#f1f5f9" },
  cardSub: { fontFamily: "Inter_400Regular", fontSize: 12, color: "#94a3b8", marginTop: 2 },
  roleBadge: { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, marginTop: 4 },
  roleBadgeText: { fontFamily: "Inter_700Bold", fontSize: 9, color: "#fff", letterSpacing: 0.5 },
  emptyText: { fontFamily: "Inter_400Regular", fontSize: 13, color: "#64748b", textAlign: "center", marginTop: 40 },
  deleteBtn: { padding: 8 },
  viewBtn: { padding: 4 },
  msgCard: { flexDirection: "row", backgroundColor: "#1e293b", borderRadius: 10, padding: 10, marginBottom: 8 },
  msgText: { fontFamily: "Inter_400Regular", fontSize: 13, color: "#e2e8f0", lineHeight: 18 },
  msgTime: { fontFamily: "Inter_400Regular", fontSize: 10, color: "#475569", marginTop: 6 },
  msgImage: { width: "100%", height: 160, borderRadius: 8, backgroundColor: "#0f172a" },
  typeBadge: { backgroundColor: "#0f172a", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  typeBadgeText: { fontSize: 10 },
  mediaBox: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#0f172a", padding: 10, borderRadius: 8, borderWidth: 1, borderColor: "#334155" },
  mediaBoxText: { fontFamily: "Inter_500Medium", fontSize: 12, color: "#cbd5e1" },
  adminMediaBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, backgroundColor: "rgba(59,130,246,0.1)", borderWidth: 1, borderColor: "rgba(59,130,246,0.3)" },
  adminMediaBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 11, color: "#60a5fa" },
  bubble: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14 },
  bubbleSender: { fontFamily: "Inter_600SemiBold", fontSize: 11, marginBottom: 3 },
  bubbleText: { fontFamily: "Inter_400Regular", fontSize: 14, color: "#f1f5f9", lineHeight: 19 },
  bubbleTime: { fontFamily: "Inter_400Regular", fontSize: 10, color: "#64748b" },
  bubbleImage: { width: 200, height: 150, borderRadius: 8, backgroundColor: "#0b1220" },
  bubbleMediaRow: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "rgba(255,255,255,0.1)", paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
  bubbleMediaText: { fontFamily: "Inter_500Medium", fontSize: 12, color: "#fff" },
  bubbleMediaBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, backgroundColor: "rgba(255,255,255,0.15)" },
  bubbleMediaBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 11, color: "#fff" },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "center", paddingHorizontal: 24 },
  modal: { backgroundColor: "#1e293b", borderRadius: 16, padding: 20, borderWidth: 1, borderColor: "#334155" },
  modalTitle: { fontFamily: "Inter_700Bold", fontSize: 18, color: "#f1f5f9", marginBottom: 16 },
  modalInput: { backgroundColor: "#0f172a", borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontFamily: "Inter_400Regular", fontSize: 14, color: "#f1f5f9", borderWidth: 1, borderColor: "#334155", marginBottom: 10 },
  roleRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  roleChip: { flex: 1, paddingVertical: 10, backgroundColor: "#0f172a", borderRadius: 8, alignItems: "center", borderWidth: 1, borderColor: "#334155" },
  roleChipText: { fontFamily: "Inter_600SemiBold", fontSize: 12, color: "#94a3b8", textTransform: "capitalize" },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: "center" },
  modalBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 14, color: "#fff" },
});
