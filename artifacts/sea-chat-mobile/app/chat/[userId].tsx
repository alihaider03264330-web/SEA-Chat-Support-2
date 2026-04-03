import { Feather } from "@expo/vector-icons";
import { Audio } from "expo-av";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import * as MediaLibrary from "expo-media-library";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { io, type Socket } from "socket.io-client";

import SEA from "@/constants/colors";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";

interface Message {
  id: number;
  sender: string;
  receiver: string;
  message: string;
  type: "text" | "image" | "pdf" | "voice" | "video";
  fileName: string | null;
  isSeen: boolean;
  timestamp: string;
}

function getInitials(name: string) {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function formatTime(ts: string) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", year: "numeric", month: "short", day: "numeric" });
}

type ListItem = { kind: "msg"; msg: Message } | { kind: "sep"; label: string; key: string };

function SeenTick({ isSeen, isMine }: { isSeen: boolean; isMine: boolean }) {
  if (!isMine) return null;
  if (isSeen) {
    return (
      <View style={tickStyles.wrap}>
        <Feather name="check" size={12} color="#4FC3F7" style={tickStyles.tick1} />
        <Feather name="check" size={12} color="#4FC3F7" style={tickStyles.tick2} />
      </View>
    );
  }
  return (
    <View style={tickStyles.wrap}>
      <Feather name="check" size={12} color="rgba(255,255,255,0.6)" />
    </View>
  );
}

const tickStyles = StyleSheet.create({
  wrap: { flexDirection: "row", alignItems: "center", marginLeft: 4, alignSelf: "flex-end" },
  tick1: { marginRight: -7 },
  tick2: {},
});

async function downloadAndSave(
  url: string,
  fileName: string,
  mediaType: "image" | "pdf" | "video"
) {
  try {
    const ext = fileName.split(".").pop()?.toLowerCase() ?? (mediaType === "image" ? "jpg" : mediaType === "video" ? "mp4" : "pdf");
    const localPath = `${FileSystem.cacheDirectory}sea_${Date.now()}.${ext}`;
    const downloadRes = await FileSystem.downloadAsync(url, localPath);
    const uri = downloadRes.uri;

    if (mediaType === "image" || mediaType === "video") {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") {
        Alert.alert(
          "Permission Required",
          "Please allow gallery access to save files to your device.",
          [{ text: "OK" }]
        );
        return;
      }
      await MediaLibrary.saveToLibraryAsync(uri);
      Alert.alert(
        "✓ Saved to Gallery",
        `${mediaType === "image" ? "Image" : "Video"} has been saved to your gallery.`,
        [{ text: "OK" }]
      );
    } else {
      const mimeType = ext === "pdf" ? "application/pdf" : "application/octet-stream";
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(uri, { mimeType, dialogTitle: `Save ${fileName}` });
      } else {
        Alert.alert("Download saved", `File saved to: ${uri}`);
      }
    }
  } catch (err) {
    console.error("Download error:", err);
    Alert.alert("Download Failed", "Could not download the file. Please check your connection and try again.");
  }
}

function MessageBubble({
  msg,
  isMine,
}: {
  msg: Message;
  isMine: boolean;
  apiBase: string;
}) {
  const [playing, setPlaying] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const screenW = Dimensions.get("window").width;
  const screenH = Dimensions.get("window").height;

  const playVoice = async () => {
    try {
      if (playing) {
        await soundRef.current?.stopAsync();
        await soundRef.current?.unloadAsync();
        soundRef.current = null;
        setPlaying(false);
        return;
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      const url = msg.message.startsWith("http")
        ? msg.message
        : `https://${process.env.EXPO_PUBLIC_DOMAIN}${msg.message}`;
      const { sound } = await Audio.Sound.createAsync({ uri: url });
      soundRef.current = sound;
      setPlaying(true);
      await sound.playAsync();
      sound.setOnPlaybackStatusUpdate(async (status) => {
        if (status.isLoaded && status.didJustFinish) {
          setPlaying(false);
          await sound.unloadAsync();
          soundRef.current = null;
        }
      });
    } catch {
      setPlaying(false);
    }
  };

  useEffect(() => {
    return () => { soundRef.current?.unloadAsync(); };
  }, []);

  const mediaUrl = msg.message.startsWith("http")
    ? msg.message
    : `https://${process.env.EXPO_PUBLIC_DOMAIN}${msg.message}`;

  // Show the original filename. If it's a raw timestamp-based name (e.g. "1731234567890.pdf"
  // stored before the filename fix), fall back to a clean label with the file extension.
  const rawFileName = msg.fileName && msg.fileName.trim() ? msg.fileName.trim() : "";
  const isTimestampName = /^\d{10,13}\.\w+$/.test(rawFileName);
  const displayFileName = rawFileName && !isTimestampName
    ? rawFileName
    : rawFileName
      ? `Attachment${rawFileName.includes(".") ? rawFileName.slice(rawFileName.lastIndexOf(".")) : ""}`
      : "Attachment";

  const handleDownload = async (type: "image" | "pdf" | "video") => {
    if (downloading) return;
    setDownloading(true);
    await downloadAndSave(mediaUrl, displayFileName, type);
    setDownloading(false);
  };

  return (
    <View style={[styles.bubbleRow, isMine && styles.bubbleRowMine]}>
      {msg.type === "text" && (
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs]}>
          <Text style={[styles.bubbleText, isMine ? styles.bubbleTextMine : styles.bubbleTextTheirs]}>
            {msg.message}
          </Text>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </View>
      )}

      {msg.type === "image" && (
        <>
          <Pressable
            style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleMedia]}
            onPress={() => setFullscreen(true)}
            onLongPress={() =>
              Alert.alert("Image", "What would you like to do?", [
                { text: "View Fullscreen", onPress: () => setFullscreen(true) },
                { text: "Save to Gallery", onPress: () => handleDownload("image") },
                { text: "Cancel", style: "cancel" },
              ])
            }
          >
            <Image source={{ uri: mediaUrl }} style={styles.msgImage} contentFit="cover" />
            <Pressable
              onPress={() => handleDownload("image")}
              style={[styles.downloadOverlay, { right: 6, bottom: 30 }]}
              hitSlop={6}
            >
              {downloading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Feather name="download" size={14} color="#fff" />
              )}
            </Pressable>
            <View style={styles.timeTick}>
              <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, { marginTop: 4 }]}>
                {formatTime(msg.timestamp)}
              </Text>
              <SeenTick isSeen={msg.isSeen} isMine={isMine} />
            </View>
          </Pressable>
          <Modal visible={fullscreen} transparent animationType="fade" onRequestClose={() => setFullscreen(false)}>
            <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.97)", justifyContent: "center", alignItems: "center" }}>
              <Pressable style={{ position: "absolute", top: 48, right: 20, zIndex: 10, padding: 10, backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 24 }} onPress={() => setFullscreen(false)}>
                <Feather name="x" size={24} color="#fff" />
              </Pressable>
              <Pressable style={{ position: "absolute", top: 48, left: 20, zIndex: 10, padding: 10, backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 24 }} onPress={() => handleDownload("image")}>
                {downloading ? <ActivityIndicator size="small" color="#fff" /> : <Feather name="download" size={24} color="#fff" />}
              </Pressable>
              <ScrollView
                maximumZoomScale={4}
                minimumZoomScale={1}
                contentContainerStyle={{ flex: 1, justifyContent: "center", alignItems: "center" }}
              >
                <Image source={{ uri: mediaUrl }} style={{ width: screenW, height: screenH * 0.85 }} contentFit="contain" />
              </ScrollView>
            </View>
          </Modal>
        </>
      )}

      {msg.type === "pdf" && (
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.pdfBubble]}>
          <View style={styles.pdfRow}>
            <View style={[styles.pdfIconWrap, { backgroundColor: isMine ? "rgba(255,255,255,0.2)" : "#EEF0F8" }]}>
              <Feather name="file-text" size={22} color={isMine ? SEA.white : SEA.navyMid} />
            </View>
            <View style={styles.pdfTextCol}>
              <Text
                style={[styles.pdfLabel, { color: isMine ? SEA.white : SEA.textPrimary }]}
                numberOfLines={2}
                ellipsizeMode="middle"
              >
                {displayFileName}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                <Pressable
                  onPress={() => Linking.openURL(mediaUrl).catch(() => Alert.alert("Cannot open", "Unable to open the file."))}
                  style={[styles.mediaBtnSmall, { paddingHorizontal: 10, paddingVertical: 5 }]}
                >
                  <Feather name="external-link" size={13} color={isMine ? "rgba(255,255,255,0.9)" : SEA.navyMid} />
                  <Text style={[styles.mediaBtnSmallText, { color: isMine ? "rgba(255,255,255,0.9)" : SEA.navyMid, fontWeight: "600" }]}>Open</Text>
                </Pressable>
                <Pressable
                  onPress={() => handleDownload("pdf")}
                  style={[styles.mediaBtnSmall, { paddingHorizontal: 10, paddingVertical: 5, backgroundColor: isMine ? "rgba(255,255,255,0.18)" : "#dbeafe", borderRadius: 8 }]}
                  disabled={downloading}
                >
                  {downloading ? (
                    <ActivityIndicator size="small" color={isMine ? "#fff" : "#2563eb"} />
                  ) : (
                    <Feather name="download" size={13} color={isMine ? "#fff" : "#2563eb"} />
                  )}
                  <Text style={[styles.mediaBtnSmallText, { color: isMine ? "#fff" : "#2563eb", fontWeight: "700" }]}>Download</Text>
                </Pressable>
              </View>
            </View>
          </View>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </View>
      )}

      {msg.type === "video" && (
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleMedia]}>
          <Pressable
            onPress={() => Linking.openURL(mediaUrl).catch(() => Alert.alert("Cannot open", "Unable to play video."))}
          >
            <View style={styles.videoThumb}>
              <View style={styles.videoPlayOverlay}>
                <Feather name="play-circle" size={48} color="rgba(255,255,255,0.92)" />
              </View>
              <Pressable
                onPress={() => handleDownload("video")}
                style={{ position: "absolute", top: 8, right: 8, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 20, padding: 7 }}
                hitSlop={8}
                disabled={downloading}
              >
                {downloading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Feather name="download" size={16} color="#fff" />
                )}
              </Pressable>
            </View>
          </Pressable>
          <View style={styles.pdfRow}>
            <View style={[styles.pdfIconWrap, { backgroundColor: isMine ? "rgba(255,255,255,0.2)" : "#EEF0F8" }]}>
              <Feather name="video" size={20} color={isMine ? SEA.white : SEA.navyMid} />
            </View>
            <View style={styles.pdfTextCol}>
              <Text style={[styles.pdfLabel, { color: isMine ? SEA.white : SEA.textPrimary }]} numberOfLines={1} ellipsizeMode="middle">
                {displayFileName}
              </Text>
              <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                <Pressable
                  onPress={() => Linking.openURL(mediaUrl).catch(() => Alert.alert("Cannot open", "Unable to play video."))}
                  style={[styles.mediaBtnSmall, { paddingHorizontal: 10, paddingVertical: 5 }]}
                >
                  <Feather name="play" size={13} color={isMine ? "rgba(255,255,255,0.9)" : SEA.navyMid} />
                  <Text style={[styles.mediaBtnSmallText, { color: isMine ? "rgba(255,255,255,0.9)" : SEA.navyMid, fontWeight: "600" }]}>Play</Text>
                </Pressable>
                <Pressable
                  onPress={() => handleDownload("video")}
                  style={[styles.mediaBtnSmall, { paddingHorizontal: 10, paddingVertical: 5, backgroundColor: isMine ? "rgba(255,255,255,0.18)" : "#dbeafe", borderRadius: 8 }]}
                  disabled={downloading}
                >
                  {downloading ? (
                    <ActivityIndicator size="small" color={isMine ? "#fff" : "#2563eb"} />
                  ) : (
                    <Feather name="download" size={13} color={isMine ? "#fff" : "#2563eb"} />
                  )}
                  <Text style={[styles.mediaBtnSmallText, { color: isMine ? "#fff" : "#2563eb", fontWeight: "700" }]}>Save to Gallery</Text>
                </Pressable>
              </View>
            </View>
          </View>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </View>
      )}

      {msg.type === "voice" && (
        <View style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs]}>
          <Pressable onPress={playVoice} style={styles.voiceRow}>
            <View style={[styles.playBtn, { backgroundColor: isMine ? "rgba(255,255,255,0.2)" : SEA.navyMid }]}>
              <Feather name={playing ? "square" : "play"} size={18} color={SEA.white} />
            </View>
            <View style={styles.waveform}>
              {[...Array(12)].map((_, i) => (
                <View
                  key={i}
                  style={[
                    styles.bar,
                    {
                      height: 8 + Math.sin((i + 1) * 0.8) * 10,
                      backgroundColor: isMine ? "rgba(255,255,255,0.6)" : SEA.navyLight,
                    },
                  ]}
                />
              ))}
            </View>
            <Text style={[styles.voiceLabel, { color: isMine ? "rgba(255,255,255,0.8)" : SEA.textSecondary }]}>
              Voice
            </Text>
          </Pressable>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </View>
      )}
    </View>
  );
}

export default function ChatScreen() {
  const insets = useSafeAreaInsets();
  const { userId, userName } = useLocalSearchParams<{ userId: string; userName: string }>();
  const { user, token, apiBase } = useAuth();
  const { clearUnread, setActiveChatId } = useNotifications();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingType, setSendingType] = useState<"image" | "pdf" | "voice" | "video" | null>(null);
  const [connected, setConnected] = useState(false);
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const inputRef = useRef<TextInput>(null);
  const socketRef = useRef<Socket | null>(null);
  const hasMarkedSeenRef = useRef(false);

  // Mark received messages as seen via REST + socket (dual-path for maximum reliability)
  const markMessagesSeenViaApi = useCallback(async (msgs: Message[]) => {
    if (!user || !token) return;
    const unseenIds = msgs
      .filter((m) => String(m.sender) === String(userId) && String(m.receiver) === String(user.id) && !m.isSeen)
      .map((m) => m.id);
    if (unseenIds.length === 0) return;

    const viewerId = String(user.id);

    // Path 1: REST API — persists to DB and emits messages_seen to sender via server socket
    try {
      await fetch(`${apiBase}/messages/mark-seen`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messageIds: unseenIds, viewerId }),
      });
    } catch (err) {
      console.warn("mark-seen REST failed:", err);
    }

    // Path 2: Socket — direct fast-path to notify sender immediately
    if (socketRef.current?.connected) {
      socketRef.current.emit("mark_seen", { messageIds: unseenIds, viewerId });
    }

    // Optimistically update local state so the receiver's UI reflects the read state
    const idSet = new Set(unseenIds);
    setMessages((prev) => prev.map((m) => (idSet.has(m.id) ? { ...m, isSeen: true } : m)));
  }, [apiBase, user, token, userId]);

  const fetchMessages = useCallback(async () => {
    if (!user || !token) return;
    try {
      const res = await fetch(
        `${apiBase}/messages?sender=${user.id}&receiver=${userId}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) return;
      const data: Message[] = await res.json();
      const reversed = data.reverse();
      setMessages(reversed);
      // Mark all received messages as seen immediately after load
      hasMarkedSeenRef.current = false;
      await markMessagesSeenViaApi(reversed);
      hasMarkedSeenRef.current = true;
    } catch {}
  }, [apiBase, user, token, userId, markMessagesSeenViaApi]);

  useEffect(() => {
    if (!userId) return;
    setActiveChatId(String(userId));
    clearUnread(String(userId));
    return () => { setActiveChatId(null); };
  }, [userId, setActiveChatId, clearUnread]);

  useEffect(() => {
    if (!token || !user) {
      router.replace("/");
      return;
    }

    fetchMessages();

    const serverUrl = `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
    const socket = io(serverUrl, {
      path: "/api/socket.io",
      transports: ["websocket"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      socket.emit("join", String(user.id));
    });

    socket.on("disconnect", () => { setConnected(false); });

    socket.on("new_message", async (msg: Message) => {
      const isRelevant =
        (String(msg.sender) === String(user.id) && String(msg.receiver) === String(userId)) ||
        (String(msg.sender) === String(userId) && String(msg.receiver) === String(user.id));
      if (!isRelevant) return;

      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [msg, ...prev];
      });

      // If the message is from the other person, mark it as seen immediately (dual-path)
      if (String(msg.sender) === String(userId) && String(msg.receiver) === String(user.id)) {
        const viewerId = String(user.id);
        // Path 1: REST (persists to DB + notifies sender via server socket)
        fetch(`${apiBase}/messages/mark-seen`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ messageIds: [msg.id], viewerId }),
        }).catch((err) => console.warn("inline mark-seen REST failed:", err));
        // Path 2: Socket (faster direct notification to sender)
        if (socket.connected) {
          socket.emit("mark_seen", { messageIds: [msg.id], viewerId });
        }
        setMessages((prev) => prev.map((m) => m.id === msg.id ? { ...m, isSeen: true } : m));
      }
    });

    // When the sender sees that the receiver has read their messages, update ticks
    socket.on("messages_seen", ({ ids }: { ids: number[] }) => {
      const idSet = new Set(ids);
      setMessages((prev) => prev.map((m) => (idSet.has(m.id) ? { ...m, isSeen: true } : m)));
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [fetchMessages, token, user, userId, apiBase]);

  const sendText = async () => {
    if (!text.trim() || !user) return;
    const msg = text.trim();
    setText("");
    setSending(true);
    try {
      await fetch(`${apiBase}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sender: String(user.id), receiver: userId, message: msg, type: "text" }),
      });
      inputRef.current?.focus();
    } catch {
    } finally {
      setSending(false);
    }
  };

  const uploadAndSend = async (
    uri: string,
    fileType: "image" | "pdf" | "voice" | "video",
    name: string,
    mimeType: string
  ) => {
    if (!user) return;
    setSending(true);
    setSendingType(fileType);
    try {
      const formData = new FormData();
      formData.append("file", { uri, name, type: mimeType } as unknown as Blob);
      formData.append("type", fileType);
      const uploadRes = await fetch(`https://${process.env.EXPO_PUBLIC_DOMAIN}/api/media/upload`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      if (!uploadRes.ok) throw new Error("Upload failed");
      const { url, fileName: serverFileName } = await uploadRes.json();
      // Prefer the client-supplied name (always the original filename from the picker).
      // Fallback to what the server echoes back in case the client name is missing.
      const resolvedFileName = name || serverFileName || null;
      await fetch(`${apiBase}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          sender: String(user.id),
          receiver: userId,
          message: url,
          type: fileType,
          fileName: resolvedFileName,
        }),
      });
    } catch {
      Alert.alert("Upload failed", "Could not send file. Please try again.");
    } finally {
      setSending(false);
      setSendingType(null);
    }
  };

  const pickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Permission needed", "Allow access to your photos to send images.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      await uploadAndSend(asset.uri, "image", asset.fileName ?? "image.jpg", asset.mimeType ?? "image/jpeg");
    }
  };

  const pickVideo = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Permission needed", "Allow access to your gallery to send videos.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Videos,
      videoMaxDuration: 300,
      quality: 1,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      const ext = asset.uri.split(".").pop()?.toLowerCase() ?? "mp4";
      await uploadAndSend(asset.uri, "video", asset.fileName ?? `video.${ext}`, asset.mimeType ?? "video/mp4");
    }
  };

  const pickDocument = async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: "*/*" });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      await uploadAndSend(asset.uri, "pdf", asset.name, asset.mimeType ?? "application/octet-stream");
    }
  };

  const startRecording = async () => {
    try {
      const { status } = await Audio.requestPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission needed", "Allow microphone access to send voice notes.");
        return;
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      setRecording(recording);
      setIsRecording(true);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      Alert.alert("Error", "Could not start recording.");
    }
  };

  const stopRecording = async () => {
    if (!recording) return;
    setIsRecording(false);
    try {
      await recording.stopAndUnloadAsync();
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
      const uri = recording.getURI();
      setRecording(null);
      if (uri) {
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        const ext = uri.split(".").pop()?.toLowerCase() ?? "m4a";
        const mimeMap: Record<string, string> = {
          m4a: "audio/m4a", aac: "audio/aac", caf: "audio/x-caf", wav: "audio/wav", mp4: "audio/mp4",
        };
        await uploadAndSend(uri, "voice", `voice.${ext}`, mimeMap[ext] ?? "audio/m4a");
      }
    } catch {
      setRecording(null);
      Alert.alert("Error", "Could not send voice note. Please try again.");
    }
  };

  const cancelRecording = async () => {
    if (!recording) return;
    setIsRecording(false);
    try {
      await recording.stopAndUnloadAsync();
      await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
    } catch {}
    setRecording(null);
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  const isMine = (msg: Message) => String(msg.sender) === String(user?.id);

  const listItems = useMemo<ListItem[]>(() => {
    const result: ListItem[] = [];
    let lastDateStr = "";
    for (const msg of messages) {
      const d = new Date(msg.timestamp);
      const dateStr = d.toDateString();
      if (dateStr !== lastDateStr) {
        result.push({ kind: "sep", label: formatDateLabel(d), key: `sep_${msg.id}_${dateStr}` });
        lastDateStr = dateStr;
      }
      result.push({ kind: "msg", msg });
    }
    return result;
  }, [messages]);

  return (
    <View style={styles.container}>
      <LinearGradient colors={[SEA.navy, SEA.navyMid]} style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerRow}>
          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <Feather name="arrow-left" size={22} color={SEA.white} />
          </Pressable>
          <View style={styles.headerAvatar}>
            <Text style={styles.headerAvatarText}>{getInitials(userName ?? "?")}</Text>
          </View>
          <View style={styles.headerInfo}>
            <Text style={styles.headerAppName} numberOfLines={1}>Spiritual Ethics Academy</Text>
            <Text style={styles.headerName} numberOfLines={1}>{userName}</Text>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, { backgroundColor: connected ? "#4CAF50" : "#9E9E9E" }]} />
              <Text style={styles.headerStatus}>{connected ? "Live" : "Connecting..."}</Text>
            </View>
          </View>
        </View>
      </LinearGradient>

      <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={0}>
        <FlatList
          data={listItems}
          keyExtractor={(item) => item.kind === "msg" ? item.msg.id.toString() : item.key}
          renderItem={({ item }) =>
            item.kind === "sep" ? (
              <View style={styles.dateSep}>
                <View style={styles.dateSepLine} />
                <Text style={styles.dateSepText}>{item.label}</Text>
                <View style={styles.dateSepLine} />
              </View>
            ) : (
              <MessageBubble msg={item.msg} isMine={isMine(item.msg)} apiBase={apiBase} />
            )
          }
          inverted
          contentContainerStyle={styles.messageList}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <Feather name="message-circle" size={40} color={SEA.textLight} />
              <Text style={styles.emptyChatText}>No messages yet</Text>
              <Text style={styles.emptyChatSub}>Say hello!</Text>
            </View>
          }
        />

        {sendingType && (
          <View style={styles.sendingBanner}>
            <ActivityIndicator size="small" color={SEA.navyMid} />
            <Text style={styles.sendingBannerText}>
              {sendingType === "image" ? "Sending image..." :
               sendingType === "video" ? "Sending video..." :
               sendingType === "pdf" ? "Sending file..." :
               "Sending voice note..."}
            </Text>
          </View>
        )}

        <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Pressable onPress={pickImage} style={styles.actionBtn} hitSlop={8}>
            <Feather name="image" size={22} color={SEA.navyLight} />
          </Pressable>
          <Pressable onPress={pickVideo} style={styles.actionBtn} hitSlop={8}>
            <Feather name="video" size={22} color={SEA.navyLight} />
          </Pressable>
          <Pressable onPress={pickDocument} style={styles.actionBtn} hitSlop={8}>
            <Feather name="paperclip" size={22} color={SEA.navyLight} />
          </Pressable>
          <View style={styles.textInputWrap}>
            <TextInput
              ref={inputRef}
              style={styles.textInput}
              placeholder="Message..."
              placeholderTextColor={SEA.textLight}
              value={text}
              onChangeText={setText}
              multiline
              maxLength={2000}
            />
          </View>
          {text.trim().length > 0 ? (
            <Pressable
              onPress={sendText}
              disabled={sending}
              style={({ pressed }) => [styles.sendBtn, pressed && { opacity: 0.8 }]}
            >
              {sending ? (
                <ActivityIndicator color={SEA.white} size="small" />
              ) : (
                <Feather name="send" size={18} color={SEA.white} />
              )}
            </Pressable>
          ) : isRecording ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable
                onPress={cancelRecording}
                style={({ pressed }) => [styles.sendBtn, { backgroundColor: SEA.danger }, pressed && { opacity: 0.8 }]}
                hitSlop={8}
              >
                <Feather name="x" size={18} color={SEA.white} />
              </Pressable>
              <Pressable
                onPress={stopRecording}
                style={({ pressed }) => [styles.sendBtn, { backgroundColor: "#22c55e" }, pressed && { opacity: 0.8 }]}
                hitSlop={8}
              >
                <Feather name="send" size={18} color={SEA.white} />
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={startRecording}
              style={({ pressed }) => [styles.sendBtn, pressed && { opacity: 0.8 }]}
              hitSlop={8}
            >
              <Feather name="mic" size={18} color={SEA.white} />
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#EEF0F8" },
  flex: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 14 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  backBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center",
  },
  headerAvatar: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center",
  },
  headerAvatarText: { fontFamily: "Inter_700Bold", fontSize: 15, color: SEA.white },
  headerInfo: { flex: 1 },
  headerAppName: { fontFamily: "Inter_400Regular", fontSize: 10, color: "rgba(255,255,255,0.65)", letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 1 },
  headerName: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: SEA.white },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 2 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  headerStatus: { fontFamily: "Inter_400Regular", fontSize: 12, color: "rgba(255,255,255,0.7)" },
  messageList: { paddingHorizontal: 12, paddingTop: 16, paddingBottom: 8, flexGrow: 1, justifyContent: "flex-end" },
  sendingBanner: {
    flexDirection: "row", alignItems: "center", gap: 8,
    backgroundColor: "#EEF0F8", borderTopWidth: 1, borderTopColor: "#CBD5E1",
    paddingHorizontal: 16, paddingVertical: 8,
  },
  sendingBannerText: { fontFamily: "Inter_500Medium", fontSize: 13, color: SEA.navyMid },
  dateSep: { flexDirection: "row", alignItems: "center", marginVertical: 12, paddingHorizontal: 8 },
  dateSepLine: { flex: 1, height: 1, backgroundColor: "#CBD5E1" },
  dateSepText: { fontFamily: "Inter_500Medium", fontSize: 11, color: "#94a3b8", marginHorizontal: 10, textAlign: "center" },
  emptyChat: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 60 },
  emptyChatText: { fontFamily: "Inter_600SemiBold", fontSize: 17, color: SEA.textPrimary },
  emptyChatSub: { fontFamily: "Inter_400Regular", fontSize: 14, color: SEA.textSecondary },
  bubbleRow: { flexDirection: "row", marginVertical: 3, alignItems: "flex-end" },
  bubbleRowMine: { justifyContent: "flex-end" },
  bubble: {
    maxWidth: "75%", borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06, shadowRadius: 4, elevation: 2,
  },
  bubbleMedia: { paddingHorizontal: 8, paddingVertical: 8 },
  pdfBubble: { paddingVertical: 12, minWidth: 200 },
  bubbleMine: { backgroundColor: SEA.navyMid, borderBottomRightRadius: 4 },
  bubbleTheirs: { backgroundColor: SEA.white, borderBottomLeftRadius: 4 },
  bubbleText: { fontFamily: "Inter_400Regular", fontSize: 15, lineHeight: 22 },
  bubbleTextMine: { color: SEA.white },
  bubbleTextTheirs: { color: SEA.textPrimary },
  timeTick: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 4 },
  bubbleTime: { fontFamily: "Inter_400Regular", fontSize: 11 },
  bubbleTimeMine: { color: "rgba(255,255,255,0.6)" },
  bubbleTimeTheirs: { color: SEA.textLight },
  msgImage: { width: 200, height: 200, borderRadius: 12 },
  videoThumb: {
    width: 200, height: 140, borderRadius: 10,
    backgroundColor: "#1A1A2E", alignItems: "center", justifyContent: "center",
    marginBottom: 8, overflow: "hidden",
  },
  videoPlayOverlay: {
    position: "absolute", alignItems: "center", justifyContent: "center",
  },
  pdfRow: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 4 },
  pdfIconWrap: {
    width: 40, height: 40, borderRadius: 10,
    alignItems: "center", justifyContent: "center", flexShrink: 0,
  },
  pdfTextCol: { flex: 1, minWidth: 0 },
  pdfLabel: { fontFamily: "Inter_600SemiBold", fontSize: 13, lineHeight: 18 },
  pdfSub: { fontFamily: "Inter_400Regular", fontSize: 11, marginTop: 2 },
  voiceRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  playBtn: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  waveform: { flexDirection: "row", alignItems: "center", gap: 3, flex: 1 },
  bar: { width: 3, borderRadius: 2, backgroundColor: SEA.navyLight },
  voiceLabel: { fontFamily: "Inter_400Regular", fontSize: 12 },
  inputBar: {
    flexDirection: "row", alignItems: "flex-end",
    paddingHorizontal: 12, paddingTop: 10,
    backgroundColor: SEA.white, borderTopWidth: 1, borderTopColor: SEA.border, gap: 8,
  },
  actionBtn: {
    width: 38, height: 38, borderRadius: 19, backgroundColor: SEA.inputBg,
    alignItems: "center", justifyContent: "center", marginBottom: 2,
  },
  textInputWrap: {
    flex: 1, backgroundColor: SEA.inputBg, borderRadius: 20,
    paddingHorizontal: 14, paddingVertical: Platform.OS === "ios" ? 10 : 6,
    borderWidth: 1, borderColor: SEA.border, maxHeight: 120, justifyContent: "center",
  },
  textInput: { fontFamily: "Inter_400Regular", fontSize: 15, color: SEA.textPrimary, maxHeight: 100, padding: 0 },
  sendBtn: {
    width: 42, height: 42, borderRadius: 21, backgroundColor: SEA.navyMid,
    alignItems: "center", justifyContent: "center", marginBottom: 2,
  },
  downloadOverlay: {
    position: "absolute", width: 26, height: 26, borderRadius: 13,
    backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center",
  },
  mediaBtnSmall: {
    flexDirection: "row", alignItems: "center", gap: 4,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8,
    backgroundColor: "rgba(0,0,0,0.08)",
  },
  mediaBtnSmallText: {
    fontFamily: "Inter_500Medium", fontSize: 11,
  },
});
