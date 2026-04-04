import { Feather } from "@expo/vector-icons";
import * as FileSystem from "expo-file-system/legacy";
import { router } from "expo-router";
import * as Sharing from "expo-sharing";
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

const API_BASE = `https://${process.env.EXPO_PUBLIC_DOMAIN}/api/admin`;
const MEDIA_BASE = `https://${process.env.EXPO_PUBLIC_DOMAIN}`;

type TabKey = "users" | "contacts" | "conversations" | "messages";

interface User { id: number; username: string; displayName: string; role: string; createdAt: string; }
interface Message { id: number; sender: string; receiver: string; message: string; type: string; fileName?: string; timestamp: string; }
interface Contact { id: number; username: string; contactUsername: string; }
interface Convo { user1: string; user2: string; lastMessage: string; lastTime: string; count: number; }

async function adminDownload(relativeUrl: string, fileName: string) {
  try {
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) { Alert.alert("Error", "Storage not available."); return; }
    const fullUrl = relativeUrl.startsWith("http") ? relativeUrl : `${MEDIA_BASE}${relativeUrl}`;
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "bin";
    const localPath = `${cacheDir}admin_${Date.now()}.${ext}`;
    const result = await FileSystem.downloadAsync(fullUrl, localPath);
    if (result.status !== 200) throw new Error(`Server returned ${result.status}`);
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(result.uri, { dialogTitle: `Save ${fileName}` });
    } else {
      await Linking.openURL(fullUrl);
    }
  } catch (err) {
    Alert.alert("Error", err instanceof Error ? err.message : "Could not download the file.");
  }
}

const ROLE_COLORS: Record<string, string> = { admin: "#7c3aed", tutor: "#0891b2", student: "#059669" };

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

async function adminFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await AsyncStorage.getItem("sea_admin_token");
  const url = `${API_BASE}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Basic ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch (networkErr) {
    throw new Error(`Network error — cannot reach server.\nURL: ${url}\n${networkErr}`);
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Server returned non-JSON response (HTTP ${res.status}).\nURL: ${url}\nResponse starts with: ${text.slice(0, 120)}`);
  }
  if (!res.ok) throw new Error((data as { error?: string }).error || "Request failed");
  return data as T;
}

export default function AdminDashboard() {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<TabKey>("users");
  const [adminUser, setAdminUser] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [convos, setConvos] = useState<Convo[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedConvo, setSelectedConvo] = useState<Convo | null>(null);
  const [loading, setLoading] = useState(false);
  const [showAddUser, setShowAddUser] = useState(false);
  const [showAssign, setShowAssign] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", displayName: "", password: "", role: "student" });
  const [assignForm, setAssignForm] = useState({ username: "", contactUsername: "" });

  useEffect(() => {
    AsyncStorage.getItem("sea_admin_user").then(u => { if (u) setAdminUser(u); });
  }, []);

  const displayNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) {
      map.set(String(u.id), u.displayName);
      map.set(u.username, u.displayName);
    }
    return map;
  }, [users]);

  const usernameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(String(u.id), u.username);
    return map;
  }, [users]);

  const getDN = (id: string) => displayNameMap.get(id) || id;
  const getUN = (id: string) => usernameMap.get(id) || id;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const allUsers = await adminFetch<User[]>("/users");
      setUsers(allUsers);
      if (tab === "contacts") {
        setContacts(await adminFetch<Contact[]>("/contacts"));
      } else if (tab === "conversations") {
        setConvos(await adminFetch<Convo[]>("/conversations"));
      } else if (tab === "messages" && selectedConvo) {
        const msgs = await adminFetch<Message[]>(`/messages?user1=${selectedConvo.user1}&user2=${selectedConvo.user2}`);
        setMessages(msgs);
      }
    } catch (e: unknown) {
      Alert.alert("Error", e instanceof Error ? e.message : "Something went wrong");
    } finally { setLoading(false); }
  }, [tab, selectedConvo]);

  useEffect(() => { load(); }, [load]);

  async function handleLogout() {
    await AsyncStorage.removeItem("sea_admin_token");
    await AsyncStorage.removeItem("sea_admin_user");
    router.replace("/");
  }

  async function handleCreateUser() {
    if (!newUser.username || !newUser.displayName || !newUser.password) {
      Alert.alert("Error", "All fields required"); return;
    }
    try {
      await adminFetch("/users", { method: "POST", body: JSON.stringify(newUser) });
      setShowAddUser(false);
      setNewUser({ username: "", displayName: "", password: "", role: "student" });
      load();
    } catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
  }

  async function handleDeleteUser(id: number, name: string) {
    Alert.alert("Delete User", `Delete ${name}?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
        try { await adminFetch(`/users/${id}`, { method: "DELETE" }); load(); }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  async function handleDeleteMessage(id: number) {
    Alert.alert("Delete Message", "Remove this message?", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
        try { await adminFetch(`/messages/${id}`, { method: "DELETE" }); load(); }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  async function deleteConversationMessages(user1: string, user2: string): Promise<void> {
    try {
      await adminFetch(`/conversations?user1=${user1}&user2=${user2}`, { method: "DELETE" });
    } catch {
      const msgs = await adminFetch<Message[]>(`/messages?user1=${user1}&user2=${user2}`);
      await Promise.all(msgs.map(m => adminFetch(`/messages/${m.id}`, { method: "DELETE" }).catch(() => {})));
    }
  }

  async function handleDeleteConversation(convo: Convo) {
    const name1 = getDN(convo.user1);
    const name2 = getDN(convo.user2);
    Alert.alert("Delete Conversation", `Delete all messages between ${name1} and ${name2}?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete All", style: "destructive", onPress: async () => {
        try {
          await deleteConversationMessages(convo.user1, convo.user2);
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
          await deleteConversationMessages(selectedConvo.user1, selectedConvo.user2);
          setMessages([]);
        }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  async function handleAssignContact() {
    if (!assignForm.username || !assignForm.contactUsername) {
      Alert.alert("Error", "Select both users"); return;
    }
    try {
      await adminFetch("/contacts", { method: "POST", body: JSON.stringify(assignForm) });
      setShowAssign(false);
      setAssignForm({ username: "", contactUsername: "" });
      load();
    } catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
  }

  async function handleRemoveContact(id: number) {
    Alert.alert("Remove", "Remove this contact assignment?", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: async () => {
        try { await adminFetch(`/contacts/${id}`, { method: "DELETE" }); load(); }
        catch (e: unknown) { Alert.alert("Error", e instanceof Error ? e.message : "Failed"); }
      }},
    ]);
  }

  const students = users.filter(u => u.role === "student");
  const tutors = users.filter(u => u.role === "tutor");

  const tabs: { key: TabKey; icon: string; label: string }[] = [
    { key: "users", icon: "users", label: "Users" },
    { key: "contacts", icon: "link", label: "Contacts" },
    { key: "conversations", icon: "message-square", label: "Chats" },
    { key: "messages", icon: "mail", label: "Messages" },
  ];

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>SEA Admin</Text>
          <Text style={styles.headerSub}>@{adminUser}</Text>
        </View>
        <Pressable onPress={handleLogout} style={styles.logoutBtn}>
          <Feather name="log-out" size={18} color="#94a3b8" />
        </Pressable>
      </View>

      {/* Stats */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.statsRow} contentContainerStyle={{ gap: 10, paddingHorizontal: 16 }}>
        {[
          { label: "Users", value: users.length, color: "#3b82f6" },
          { label: "Students", value: students.length, color: "#059669" },
          { label: "Tutors", value: tutors.length, color: "#0891b2" },
          { label: "Chats", value: convos.length, color: "#7c3aed" },
        ].map(s => (
          <View key={s.label} style={[styles.statCard, { borderLeftColor: s.color }]}>
            <Text style={[styles.statNum, { color: s.color }]}>{s.value}</Text>
            <Text style={styles.statLabel}>{s.label}</Text>
          </View>
        ))}
      </ScrollView>

      {/* Tabs */}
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

          {/* USERS TAB */}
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
                <View key={u.id} style={styles.card}>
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
                  <Pressable onPress={() => handleDeleteUser(u.id, u.displayName)} style={styles.deleteBtn}>
                    <Feather name="trash-2" size={16} color="#f87171" />
                  </Pressable>
                </View>
              ))}
              {users.length === 0 && <Text style={styles.emptyText}>No users yet.</Text>}
            </View>
          )}

          {/* CONTACTS TAB */}
          {tab === "contacts" && (
            <View>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Contact Assignments</Text>
                <Pressable style={styles.addBtn} onPress={() => setShowAssign(true)}>
                  <Feather name="plus" size={14} color="#fff" />
                  <Text style={styles.addBtnText}>Assign</Text>
                </Pressable>
              </View>
              <Text style={styles.hint}>Students and tutors only see their assigned contacts.</Text>
              {contacts.map(c => (
                <View key={c.id} style={styles.card}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}><Text style={{ color: "#60a5fa" }}>@{c.username}</Text> ↔ <Text style={{ color: "#34d399" }}>@{c.contactUsername}</Text></Text>
                  </View>
                  <Pressable onPress={() => handleRemoveContact(c.id)} style={styles.deleteBtn}>
                    <Feather name="x" size={16} color="#f87171" />
                  </Pressable>
                </View>
              ))}
              {contacts.length === 0 && <Text style={styles.emptyText}>No contacts assigned yet.</Text>}
            </View>
          )}

          {/* CONVERSATIONS TAB */}
          {tab === "conversations" && (
            <View>
              <Text style={[styles.sectionTitle, { marginBottom: 12 }]}>All Conversations ({convos.length})</Text>
              {convos.map((c, i) => (
                <View key={i} style={styles.card}>
                  <View style={{ width: 52, height: 42, marginRight: 12 }}>
                    <UserAvatar id={c.user1} name={getDN(c.user1)} size={32} />
                    <View style={{ position: "absolute", bottom: 0, right: 0, borderRadius: 16, borderWidth: 2, borderColor: "#1e293b" }}>
                      <UserAvatar id={c.user2} name={getDN(c.user2)} size={28} />
                    </View>
                  </View>
                  <Pressable style={{ flex: 1 }} onPress={() => { setSelectedConvo(c); setTab("messages"); }}>
                    <Text style={styles.cardTitle}>
                      <Text style={{ color: "#60a5fa" }}>{getDN(c.user1)}</Text>
                      <Text style={{ color: "#94a3b8" }}> ↔ </Text>
                      <Text style={{ color: "#34d399" }}>{getDN(c.user2)}</Text>
                    </Text>
                    <Text style={[styles.cardSub, { color: "#475569" }]}>@{getUN(c.user1)} ↔ @{getUN(c.user2)}</Text>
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

          {/* MESSAGES TAB */}
          {tab === "messages" && (
            <View>
              <Pressable onPress={() => { setTab("conversations"); setSelectedConvo(null); }} style={styles.backRow}>
                <Feather name="arrow-left" size={16} color="#60a5fa" />
                <Text style={styles.backRowText}>Back to conversations</Text>
              </Pressable>
              {selectedConvo && (
                <View style={[styles.sectionHeader, { marginBottom: 12 }]}>
                  <View>
                    <Text style={styles.sectionTitle}>
                      {getDN(selectedConvo.user1)} ↔ {getDN(selectedConvo.user2)}
                    </Text>
                    <Text style={[styles.cardSub, { color: "#475569" }]}>@{getUN(selectedConvo.user1)} ↔ @{getUN(selectedConvo.user2)}</Text>
                  </View>
                  {messages.length > 0 && (
                    <Pressable style={styles.deleteAllBtn} onPress={handleDeleteAllMessages}>
                      <Feather name="trash-2" size={13} color="#fff" />
                      <Text style={styles.deleteAllBtnText}>Delete All</Text>
                    </Pressable>
                  )}
                </View>
              )}
              {!selectedConvo && <Text style={styles.emptyText}>Select a conversation first.</Text>}
              {messages.map(msg => {
                const fullMediaUrl = msg.message.startsWith("http")
                  ? msg.message
                  : `${MEDIA_BASE}${msg.message}`;
                const mediaFileName = msg.fileName || msg.message.split("/").pop() || "file";
                return (
                  <View key={msg.id} style={styles.msgCard}>
                    <View style={{ marginRight: 10, paddingTop: 2 }}>
                      <UserAvatar id={msg.sender} name={getDN(msg.sender)} size={34} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 4 }}>
                        <Text style={{ color: "#60a5fa", fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{getDN(msg.sender)}</Text>
                        <Text style={{ color: "#475569", fontSize: 11 }}>(@{getUN(msg.sender)})</Text>
                        <Text style={{ color: "#475569", fontSize: 11 }}>→</Text>
                        <Text style={{ color: "#34d399", fontFamily: "Inter_600SemiBold", fontSize: 13 }}>{getDN(msg.receiver)}</Text>
                        <Text style={{ color: "#475569", fontSize: 11 }}>(@{getUN(msg.receiver)})</Text>
                        {msg.type !== "text" && (
                          <View style={styles.typeBadge}>
                            <Text style={styles.typeBadgeText}>
                              {msg.type === "image" ? "📷 Image" : msg.type === "voice" ? "🎤 Voice" : msg.type === "pdf" ? "📄 PDF" : msg.type === "video" ? "🎥 Video" : msg.type}
                            </Text>
                          </View>
                        )}
                      </View>
                      {msg.type === "image" ? (
                        <View>
                          <Pressable onPress={() => Linking.openURL(fullMediaUrl)}>
                            <Image source={{ uri: fullMediaUrl }} style={styles.msgImage} resizeMode="cover" />
                          </Pressable>
                          <Pressable
                            style={styles.adminMediaBtn}
                            onPress={() => adminDownload(msg.message, mediaFileName)}
                          >
                            <Feather name="download" size={13} color="#60a5fa" />
                            <Text style={styles.adminMediaBtnText}>Download Image</Text>
                          </Pressable>
                        </View>
                      ) : msg.type === "voice" ? (
                        <View>
                          <Pressable
                            style={styles.mediaBox}
                            onPress={() => Linking.openURL(fullMediaUrl).catch(() => {})}
                          >
                            <Feather name="mic" size={16} color="#60a5fa" />
                            <Text style={styles.mediaBoxText}>Voice Note</Text>
                            <Feather name="external-link" size={13} color="#475569" />
                          </Pressable>
                          <Pressable
                            style={styles.adminMediaBtn}
                            onPress={() => adminDownload(msg.message, mediaFileName)}
                          >
                            <Feather name="download" size={13} color="#60a5fa" />
                            <Text style={styles.adminMediaBtnText}>Download Audio</Text>
                          </Pressable>
                        </View>
                      ) : msg.type === "video" ? (
                        <View>
                          <Pressable
                            style={styles.mediaBox}
                            onPress={() => Linking.openURL(fullMediaUrl).catch(() => {})}
                          >
                            <Feather name="video" size={16} color="#a78bfa" />
                            <Text style={styles.mediaBoxText}>{mediaFileName}</Text>
                            <Feather name="external-link" size={13} color="#475569" />
                          </Pressable>
                          <Pressable
                            style={styles.adminMediaBtn}
                            onPress={() => adminDownload(msg.message, mediaFileName)}
                          >
                            <Feather name="download" size={13} color="#a78bfa" />
                            <Text style={[styles.adminMediaBtnText, { color: "#a78bfa" }]}>Download Video</Text>
                          </Pressable>
                        </View>
                      ) : msg.type === "pdf" ? (
                        <View>
                          <Pressable
                            style={styles.mediaBox}
                            onPress={() => Linking.openURL(fullMediaUrl).catch(() => {})}
                          >
                            <Feather name="file-text" size={16} color="#f59e0b" />
                            <Text style={styles.mediaBoxText} numberOfLines={1}>{msg.fileName || "Document"}</Text>
                            <Feather name="external-link" size={13} color="#475569" />
                          </Pressable>
                          <Pressable
                            style={styles.adminMediaBtn}
                            onPress={() => adminDownload(msg.message, msg.fileName || "document.pdf")}
                          >
                            <Feather name="download" size={13} color="#f59e0b" />
                            <Text style={[styles.adminMediaBtnText, { color: "#f59e0b" }]}>Download PDF</Text>
                          </Pressable>
                        </View>
                      ) : (
                        <Text style={styles.msgText} numberOfLines={3}>{msg.message}</Text>
                      )}
                      <Text style={styles.msgTime}>{new Date(msg.timestamp).toLocaleString()}</Text>
                    </View>
                    <Pressable onPress={() => handleDeleteMessage(msg.id)} style={styles.deleteBtn}>
                      <Feather name="trash-2" size={16} color="#f87171" />
                    </Pressable>
                  </View>
                );
              })}
              {selectedConvo && messages.length === 0 && <Text style={styles.emptyText}>No messages.</Text>}
            </View>
          )}
        </ScrollView>
      )}

      {/* Add User Modal */}
      <Modal visible={showAddUser} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Add New User</Text>
            <TextInput style={styles.modalInput} placeholder="Display Name" placeholderTextColor="#64748b" value={newUser.displayName} onChangeText={v => setNewUser(p => ({ ...p, displayName: v }))} />
            <TextInput style={styles.modalInput} placeholder="Username" placeholderTextColor="#64748b" value={newUser.username} onChangeText={v => setNewUser(p => ({ ...p, username: v }))} autoCapitalize="none" />
            <TextInput style={styles.modalInput} placeholder="Password" placeholderTextColor="#64748b" value={newUser.password} onChangeText={v => setNewUser(p => ({ ...p, password: v }))} secureTextEntry />
            <Text style={styles.modalLabel}>Role</Text>
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 16 }}>
              {["student", "tutor", "admin"].map(role => (
                <Pressable key={role} onPress={() => setNewUser(p => ({ ...p, role }))}
                  style={[styles.roleChip, newUser.role === role && styles.roleChipActive]}>
                  <Text style={[styles.roleChipText, newUser.role === role && styles.roleChipTextActive]}>{role}</Text>
                </Pressable>
              ))}
            </View>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable style={[styles.modalBtn, styles.modalBtnCancel]} onPress={() => setShowAddUser(false)}>
                <Text style={styles.modalBtnCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.modalBtn, styles.modalBtnPrimary]} onPress={handleCreateUser}>
                <Text style={styles.modalBtnPrimaryText}>Create</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Assign Contact Modal */}
      <Modal visible={showAssign} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>Assign Contact</Text>
            <Text style={styles.hint}>Pick a student and a tutor to connect them.</Text>
            <Text style={styles.modalLabel}>Student</Text>
            <ScrollView style={{ maxHeight: 120, marginBottom: 12 }}>
              {students.map(s => (
                <Pressable key={s.id} onPress={() => setAssignForm(p => ({ ...p, username: s.username }))}
                  style={[styles.selectItem, assignForm.username === s.username && styles.selectItemActive]}>
                  <Text style={{ color: assignForm.username === s.username ? "#60a5fa" : "#94a3b8" }}>{s.displayName} (@{s.username})</Text>
                </Pressable>
              ))}
              {students.length === 0 && <Text style={{ color: "#475569", fontSize: 13 }}>No students yet.</Text>}
            </ScrollView>
            <Text style={styles.modalLabel}>Tutor</Text>
            <ScrollView style={{ maxHeight: 120, marginBottom: 16 }}>
              {tutors.map(t => (
                <Pressable key={t.id} onPress={() => setAssignForm(p => ({ ...p, contactUsername: t.username }))}
                  style={[styles.selectItem, assignForm.contactUsername === t.username && styles.selectItemActive]}>
                  <Text style={{ color: assignForm.contactUsername === t.username ? "#60a5fa" : "#94a3b8" }}>{t.displayName} (@{t.username})</Text>
                </Pressable>
              ))}
              {tutors.length === 0 && <Text style={{ color: "#475569", fontSize: 13 }}>No tutors yet.</Text>}
            </ScrollView>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Pressable style={[styles.modalBtn, styles.modalBtnCancel]} onPress={() => setShowAssign(false)}>
                <Text style={styles.modalBtnCancelText}>Cancel</Text>
              </Pressable>
              <Pressable style={[styles.modalBtn, styles.modalBtnPrimary]} onPress={handleAssignContact}>
                <Text style={styles.modalBtnPrimaryText}>Assign</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0f172a" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: "#1e293b" },
  headerTitle: { fontFamily: "Inter_700Bold", fontSize: 20, color: "#f1f5f9" },
  headerSub: { fontFamily: "Inter_400Regular", fontSize: 12, color: "#64748b", marginTop: 1 },
  logoutBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#1e293b", alignItems: "center", justifyContent: "center" },
  statsRow: { maxHeight: 80, paddingVertical: 12 },
  statCard: { backgroundColor: "#1e293b", borderRadius: 10, padding: 12, minWidth: 80, borderLeftWidth: 3 },
  statNum: { fontFamily: "Inter_700Bold", fontSize: 22 },
  statLabel: { fontFamily: "Inter_400Regular", fontSize: 11, color: "#94a3b8", marginTop: 2 },
  tabBar: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#1e293b" },
  tabItem: { flex: 1, alignItems: "center", paddingVertical: 10, gap: 3 },
  tabItemActive: { borderBottomWidth: 2, borderBottomColor: "#3b82f6" },
  tabLabel: { fontFamily: "Inter_400Regular", fontSize: 11, color: "#64748b" },
  tabLabelActive: { color: "#60a5fa", fontFamily: "Inter_600SemiBold" },
  content: { flex: 1, padding: 16 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  sectionHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12 },
  sectionTitle: { fontFamily: "Inter_700Bold", fontSize: 16, color: "#f1f5f9" },
  addBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#3b82f6", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  addBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 13, color: "#fff" },
  hint: { fontFamily: "Inter_400Regular", fontSize: 13, color: "#64748b", marginBottom: 14 },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: "#1e293b", borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: "#334155" },
  roleIndicator: { width: 4, height: "100%", borderRadius: 2, marginRight: 12 },
  cardTitle: { fontFamily: "Inter_600SemiBold", fontSize: 14, color: "#f1f5f9" },
  cardSub: { fontFamily: "Inter_400Regular", fontSize: 12, color: "#94a3b8", marginTop: 2 },
  roleBadge: { alignSelf: "flex-start", borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2, marginTop: 6 },
  roleBadgeText: { fontFamily: "Inter_600SemiBold", fontSize: 10, color: "#fff", letterSpacing: 0.5 },
  deleteBtn: { padding: 8, borderRadius: 8, backgroundColor: "rgba(239,68,68,0.1)" },
  viewBtn: { padding: 8, borderRadius: 8, backgroundColor: "rgba(96,165,250,0.1)" },
  deleteAllBtn: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#ef4444", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  deleteAllBtnText: { fontFamily: "Inter_600SemiBold", fontSize: 13, color: "#fff" },
  typeBadge: { backgroundColor: "rgba(71,85,105,0.5)", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  typeBadgeText: { fontFamily: "Inter_500Medium", fontSize: 10, color: "#94a3b8" },
  msgImage: { width: "100%", height: 160, borderRadius: 8, marginVertical: 6, backgroundColor: "#0f172a" },
  mediaBox: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#0f172a", borderRadius: 8, padding: 10, marginVertical: 4, borderWidth: 1, borderColor: "#334155" },
  mediaBoxText: { fontFamily: "Inter_500Medium", fontSize: 13, color: "#94a3b8" },
  emptyText: { fontFamily: "Inter_400Regular", fontSize: 14, color: "#475569", textAlign: "center", paddingVertical: 32 },
  backRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 16 },
  backRowText: { fontFamily: "Inter_600SemiBold", fontSize: 14, color: "#60a5fa" },
  msgCard: { flexDirection: "row", backgroundColor: "#1e293b", borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: "#334155" },
  msgText: { fontFamily: "Inter_400Regular", fontSize: 14, color: "#e2e8f0" },
  msgTime: { fontFamily: "Inter_400Regular", fontSize: 11, color: "#475569", marginTop: 4 },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "flex-end" },
  modal: { backgroundColor: "#1e293b", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 24, borderWidth: 1, borderColor: "#334155" },
  modalTitle: { fontFamily: "Inter_700Bold", fontSize: 18, color: "#f1f5f9", marginBottom: 16 },
  modalLabel: { fontFamily: "Inter_500Medium", fontSize: 13, color: "#94a3b8", marginBottom: 6 },
  modalInput: { backgroundColor: "#0f172a", borderWidth: 1, borderColor: "#334155", borderRadius: 10, padding: 12, color: "#f1f5f9", fontFamily: "Inter_400Regular", fontSize: 15, marginBottom: 12 },
  roleChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: "#334155" },
  roleChipActive: { borderColor: "#3b82f6", backgroundColor: "rgba(59,130,246,0.15)" },
  roleChipText: { fontFamily: "Inter_500Medium", fontSize: 13, color: "#64748b", textTransform: "capitalize" },
  roleChipTextActive: { color: "#60a5fa" },
  modalBtn: { flex: 1, height: 48, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  modalBtnCancel: { backgroundColor: "#0f172a", borderWidth: 1, borderColor: "#334155" },
  modalBtnCancelText: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: "#94a3b8" },
  modalBtnPrimary: { backgroundColor: "#3b82f6" },
  modalBtnPrimaryText: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: "#fff" },
  selectItem: { padding: 10, borderRadius: 8, marginBottom: 4 },
  selectItemActive: { backgroundColor: "rgba(59,130,246,0.15)" },
  adminMediaBtn: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 8, backgroundColor: "rgba(96,165,250,0.08)", alignSelf: "flex-start" },
  adminMediaBtnText: { fontFamily: "Inter_500Medium", fontSize: 12, color: "#60a5fa" },
});
