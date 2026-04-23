import { Feather } from "@expo/vector-icons";
import { Audio } from "expo-av";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import * as MediaLibrary from "expo-media-library";
import * as IntentLauncher from "expo-intent-launcher";
import * as Notifications from "expo-notifications";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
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
  useWindowDimensions,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { Swipeable } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { onValue, push, ref, remove, update } from "firebase/database";
import { io as socketIO } from "socket.io-client";
import {
  enqueueUpload,
  dequeueUpload,
  getUploadQueue,
  uploadInChunks,
  uploadWithProgress,
  updateUploadChunks,
  clearUploadQueue,
  CHUNK_SIZE,
  type UploadProgress,
} from "@/lib/uploadQueue";
import {
  showUploadNotification,
  clearUploadNotification,
  showUploadCompleteNotification,
} from "@/lib/uploadNotification";
import { uploadToFirebaseStorage } from "@/lib/firebaseStorageUpload";
import { uploadFileNative } from "@/lib/nativeUpload";

import SEA from "@/constants/colors";
import { getChatId, rtdb } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";

// ─── Presence helpers ──────────────────────────────────────────────────────
interface PresenceData {
  online: boolean;
  lastSeen: number | null;
}

function formatLastSeen(ts: number | null): string {
  if (!ts) return "Last seen recently";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "Last seen just now";
  if (diff < 3_600_000) return `Last seen ${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `Last seen ${Math.floor(diff / 3_600_000)}h ago`;
  const d = new Date(ts);
  return `Last seen ${d.toLocaleDateString([], { month: "short", day: "numeric" })}`;
}
// ──────────────────────────────────────────────────────────────────────────

interface ReplyTo {
  id: string;
  snippet: string;
  type: Message["type"];
  sender: string;
}

interface Message {
  id: string;
  dbId?: number | null;
  sender: string;
  receiver: string;
  message: string;
  type: "text" | "image" | "pdf" | "voice" | "video" | "images";
  fileName: string | null;
  isSeen: boolean;
  timestamp: string;
  edited?: boolean;
  replyTo?: ReplyTo | null;
}

interface ImagesPayload {
  urls: string[];
  names: string[];
  caption?: string;
}

// Build a short snippet describing a message for use in reply preview / quote
function buildReplySnippet(m: { message: string; type: Message["type"]; fileName?: string | null }): string {
  switch (m.type) {
    case "text":
      return m.message.length > 80 ? m.message.slice(0, 80) + "…" : m.message;
    case "image":
      return "Photo";
    case "images": {
      try {
        const p = JSON.parse(m.message) as ImagesPayload;
        const n = p?.urls?.length ?? 0;
        const cap = p?.caption ? ` · ${p.caption.slice(0, 40)}` : "";
        return `${n > 1 ? `${n} Photos` : "Photo"}${cap}`;
      } catch { return "Photo"; }
    }
    case "video": return m.fileName || "Video";
    case "pdf": return m.fileName || "Document";
    case "voice": return "Voice message";
    default: return "Message";
  }
}

// ─── Linkified text — taps on URLs open them with one click ───────────────
const URL_RX = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
function LinkifiedText({
  text,
  baseStyle,
  linkColor,
}: {
  text: string;
  baseStyle: any;
  linkColor: string;
}) {
  const parts = text.split(URL_RX);
  return (
    <Text style={baseStyle} selectable>
      {parts.map((part, i) => {
        if (!part) return null;
        if (URL_RX.test(part)) {
          URL_RX.lastIndex = 0;
          const url = part.startsWith("http") ? part : `https://${part}`;
          return (
            <Text
              key={i}
              style={{ color: linkColor, textDecorationLine: "underline" }}
              onPress={() => Linking.openURL(url).catch(() => {})}
            >
              {part}
            </Text>
          );
        }
        return <Text key={i}>{part}</Text>;
      })}
    </Text>
  );
}

function parseImagesPayload(raw: string): ImagesPayload | null {
  try {
    const v = JSON.parse(raw);
    if (v && Array.isArray(v.urls)) return v as ImagesPayload;
  } catch {}
  return null;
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

// ─── Sensitive-content filter ─────────────────────────────────────────────
// Matches phone numbers, e-mail addresses and social-media profile/page URLs.
// Messages are stored as-is on the server (visible in the admin panel) but the
// display text shown to both sender and receiver is replaced with a placeholder.
const SENSITIVE_PATTERNS: RegExp[] = [
  // E-mail addresses
  /[\w.+\-]+@[\w\-]+\.[\w.\-]+/gi,
  // Phone numbers  (7–15 digits, optional + prefix, spaces/dashes/parens ok)
  /(\+?[\d][\d\s\-().]{5,13}\d)/g,
  // TikTok, Facebook, Instagram — full URLs or bare domains
  /(https?:\/\/)?(www\.)?(tiktok\.com|vm\.tiktok\.com|facebook\.com|fb\.com|m\.facebook\.com|instagram\.com|instagr\.am)[^\s]*/gi,
  // @handle style social links (e.g. @username)
  /@[a-zA-Z0-9._]{3,30}/g,
];
const PLACEHOLDER = "🚫 [Contact info hidden]";

function filterSensitiveContent(text: string): { filtered: string; wasCensored: boolean } {
  let out = text;
  let censored = false;
  for (const re of SENSITIVE_PATTERNS) {
    re.lastIndex = 0; // reset stateful regex
    if (re.test(out)) {
      censored = true;
      re.lastIndex = 0;
      out = out.replace(re, PLACEHOLDER);
    }
  }
  return { filtered: out, wasCensored: censored };
}
// ─────────────────────────────────────────────────────────────────────────────

async function downloadAndSave(
  url: string,
  fileName: string,
  mediaType: "image" | "pdf" | "video"
) {
  try {
    const cacheDir = FileSystem.cacheDirectory;
    if (!cacheDir) throw new Error("Storage not available on this device");

    if (mediaType === "pdf") {
      const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
      const docDir = FileSystem.documentDirectory;
      const dlDir = docDir ? `${docDir}SEAChatDL/` : null;
      if (dlDir) {
        await FileSystem.makeDirectoryAsync(dlDir, { intermediates: true }).catch(() => {});
        const savePath = `${dlDir}${Date.now()}_${safeFileName}`;
        const downloadRes = await FileSystem.downloadAsync(url, savePath);
        if (downloadRes.status === 200) {
          const localPath = downloadRes.uri;
          const canShare = await Sharing.isAvailableAsync();
          Alert.alert(
            "PDF Saved",
            `"${fileName}" has been saved to your device.`,
            [
              {
                text: "Open",
                onPress: async () => {
                  try {
                    if (canShare) {
                      await Sharing.shareAsync(localPath, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
                    } else {
                      await Linking.openURL(localPath);
                    }
                  } catch {
                    Alert.alert("Cannot open", "Please open it from your Files app under SEAChatDL.");
                  }
                },
              },
              { text: "OK", style: "cancel" },
            ]
          );
          return;
        }
      }
      // Fallback: try sharing directly from the remote URL
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        // Download to cache then share
        const cacheDir = FileSystem.cacheDirectory;
        if (cacheDir) {
          const tempPath = `${cacheDir}${Date.now()}_${safeFileName}`;
          const dlRes = await FileSystem.downloadAsync(url, tempPath).catch(() => null);
          if (dlRes && dlRes.status === 200) {
            await Sharing.shareAsync(dlRes.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
            return;
          }
        }
      }
      await Linking.openURL(url).catch(() => {
        Alert.alert("Cannot open", "Unable to open this PDF. Please try again.");
      });
      return;
    }

    const ext = fileName.split(".").pop()?.toLowerCase() ?? (mediaType === "image" ? "jpg" : "mp4");
    const localPath = `${cacheDir}sea_${Date.now()}.${ext}`;

    const downloadRes = await FileSystem.downloadAsync(url, localPath, {
      headers: { "Cache-Control": "no-cache" },
    });

    if (downloadRes.status !== 200) {
      throw new Error(`Server returned ${downloadRes.status} for this file`);
    }

    const perm = await MediaLibrary.requestPermissionsAsync();
    if (perm.status !== "granted") {
      Alert.alert(
        "Permission Required",
        "Please allow gallery access to save files to your device.",
        [{ text: "OK" }]
      );
      return;
    }
    const asset = await MediaLibrary.createAssetAsync(downloadRes.uri);
    await MediaLibrary.createAlbumAsync("SEA Chat", asset, false).catch(() => {});
    Alert.alert(
      "✓ Saved to Gallery",
      `${mediaType === "image" ? "Image" : "Video"} has been saved to your gallery.`,
      [{ text: "OK" }]
    );
  } catch (err) {
    console.error("Download error:", err);
    Alert.alert("Download Failed", err instanceof Error ? err.message : "Could not download the file. Please try again.");
  }
}

function SwipeToReply({ children, onReply }: { children: React.ReactNode; onReply: () => void }) {
  const ref = useRef<Swipeable>(null);
  return (
    <Swipeable
      ref={ref}
      friction={2}
      leftThreshold={48}
      overshootLeft={false}
      renderLeftActions={(progress) => (
        <View style={{ width: 60, justifyContent: "center", alignItems: "center" }}>
          <View style={{ backgroundColor: SEA.accent, width: 36, height: 36, borderRadius: 18, justifyContent: "center", alignItems: "center" }}>
            <Feather name="corner-up-left" size={18} color={SEA.white} />
          </View>
        </View>
      )}
      onSwipeableWillOpen={(direction) => {
        if (direction === "left") {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          onReply();
          requestAnimationFrame(() => ref.current?.close());
        }
      }}
    >
      {children}
    </Swipeable>
  );
}

const MessageBubble = React.memo(function MessageBubble({
  msg,
  isMine,
  onLongPress,
  onReplyPress,
  myId,
  otherName,
}: {
  msg: Message;
  isMine: boolean;
  apiBase: string;
  onLongPress?: () => void;
  onReplyPress?: (replyId: string) => void;
  myId: string;
  otherName: string;
}) {
  const [playing, setPlaying] = useState(false);
  const [loadingVoice, setLoadingVoice] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [pdfDownloadPct, setPdfDownloadPct] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const soundRef = useRef<Audio.Sound | null>(null);
  const { width: screenW, height: screenH } = useWindowDimensions();

  const audioModeSetRef = useRef(false);

  const playVoice = async () => {
    try {
      if (playing) {
        await soundRef.current?.stopAsync();
        await soundRef.current?.unloadAsync();
        soundRef.current = null;
        setPlaying(false);
        return;
      }
      setLoadingVoice(true);
      // Only set audio mode once — repeated calls add latency on every tap
      if (!audioModeSetRef.current) {
        await Audio.setAudioModeAsync({
          allowsRecordingIOS: false,
          playsInSilentModeIOS: true,
          staysActiveInBackground: false,
          shouldDuckAndroid: true,
        });
        audioModeSetRef.current = true;
      }
      const url = msg.message.startsWith("http")
        ? msg.message
        : `https://${process.env.EXPO_PUBLIC_DOMAIN}${msg.message}`;
      const { sound } = await Audio.Sound.createAsync(
        { uri: url },
        { shouldPlay: true, progressUpdateIntervalMillis: 200, volume: 1.0, rate: 1.0 },
        async (status) => {
          if (status.isLoaded && status.didJustFinish) {
            setPlaying(false);
            await sound.unloadAsync();
            soundRef.current = null;
          }
        },
        false // downloadFirst = false → stream immediately without waiting for full download
      );
      soundRef.current = sound;
      setLoadingVoice(false);
      setPlaying(true);
    } catch {
      setLoadingVoice(false);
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

    if (type === "pdf") {
      try {
        const safeFileName = displayFileName.replace(/[^a-zA-Z0-9._-]/g, "_");
        // Use cacheDirectory — it's always writable and shareable on both iOS & Android
        const cacheDir = FileSystem.cacheDirectory;
        if (!cacheDir) throw new Error("Storage not available on this device");
        const savePath = `${cacheDir}${Date.now()}_${safeFileName}`;
        setPdfDownloadPct(0);

        const resumable = FileSystem.createDownloadResumable(
          mediaUrl,
          savePath,
          {},
          (downloadProgress) => {
            const { totalBytesWritten, totalBytesExpectedToWrite } = downloadProgress;
            if (totalBytesExpectedToWrite > 0) {
              const pct = Math.round((totalBytesWritten / totalBytesExpectedToWrite) * 100);
              setPdfDownloadPct(Math.min(pct, 99));
            } else {
              // Server didn't send Content-Length — show indeterminate pulsing progress
              setPdfDownloadPct((prev) => Math.min((prev ?? 0) + 5, 80));
            }
          }
        );

        const result = await resumable.downloadAsync();
        setPdfDownloadPct(100);

        if (!result || result.status < 200 || result.status >= 300) {
          throw new Error(`Server returned status ${result?.status ?? "unknown"}`);
        }

        const localUri = result.uri;
        setPdfDownloadPct(null);

        if (Platform.OS === "android") {
          // On Android: get a content:// URI (FileProvider) then fire ACTION_VIEW
          // so the system opens an actual PDF viewer app — NOT the contact share sheet
          try {
            const contentUri = await FileSystem.getContentUriAsync(localUri);
            await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
              data: contentUri,
              type: "application/pdf",
              flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
            });
          } catch {
            // Fallback: open remote URL in browser if no PDF viewer is installed
            await Linking.openURL(mediaUrl).catch(() => {
              Alert.alert("No PDF Viewer", "Please install a PDF viewer app (e.g. Adobe Acrobat) to open this file.");
            });
          }
        } else {
          // iOS: shareAsync opens the share sheet where user can "Open in…" any PDF app
          const canShare = await Sharing.isAvailableAsync();
          if (canShare) {
            await Sharing.shareAsync(localUri, {
              mimeType: "application/pdf",
              UTI: "com.adobe.pdf",
              dialogTitle: `Open ${displayFileName}`,
            });
          } else {
            await Linking.openURL(mediaUrl).catch(() => {
              Alert.alert("Cannot open", "No PDF viewer found on this device.");
            });
          }
        }
      } catch (err) {
        setPdfDownloadPct(null);
        Alert.alert(
          "Download Failed",
          err instanceof Error ? err.message : "Could not download the file. Please try again."
        );
      } finally {
        setDownloading(false);
      }
      return;
    }

    await downloadAndSave(mediaUrl, displayFileName, type);
    setDownloading(false);
  };

  const ReplyQuote = msg.replyTo ? (
    <Pressable
      onPress={() => onReplyPress?.(msg.replyTo!.id)}
      style={{
        borderLeftWidth: 3,
        borderLeftColor: isMine ? "rgba(255,255,255,0.7)" : SEA.navyMid,
        backgroundColor: isMine ? "rgba(255,255,255,0.12)" : "rgba(26,35,126,0.06)",
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 6,
        marginBottom: 6,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          fontSize: 11,
          fontFamily: "Inter_600SemiBold",
          color: isMine ? "rgba(255,255,255,0.9)" : SEA.navyMid,
        }}
      >
        {msg.replyTo.sender === myId ? "You" : (otherName || "Reply")}
      </Text>
      <Text
        numberOfLines={2}
        style={{
          fontSize: 12,
          fontFamily: "Inter_400Regular",
          color: isMine ? "rgba(255,255,255,0.85)" : SEA.textSecondary,
          marginTop: 1,
        }}
      >
        {msg.replyTo.snippet}
      </Text>
    </Pressable>
  ) : null;

  return (
    <View style={[styles.bubbleRow, isMine && styles.bubbleRowMine]}>
      {msg.type === "text" && (() => {
        const { filtered, wasCensored } = filterSensitiveContent(msg.message);
        const linkColor = isMine ? "#BBDEFB" : "#1A237E";
        return (
        <Pressable
          onLongPress={onLongPress}
          delayLongPress={250}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs]}
        >
          {ReplyQuote}
          <LinkifiedText
            text={filtered}
            baseStyle={[styles.bubbleText, isMine ? styles.bubbleTextMine : styles.bubbleTextTheirs]}
            linkColor={linkColor}
          />
          {wasCensored && (
            <Text style={{ fontSize: 10, color: isMine ? "rgba(255,255,255,0.55)" : "#94a3b8", fontFamily: "Inter_400Regular", marginTop: 2 }}>
              Contact info is not allowed
            </Text>
          )}
          <View style={styles.timeTick}>
            {msg.edited && (
              <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, { fontStyle: "italic", marginRight: 4 }]}>
                edited
              </Text>
            )}
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </Pressable>
        );
      })()}

      {msg.type === "images" && (() => {
        const payload = parseImagesPayload(msg.message);
        if (!payload || payload.urls.length === 0) return null;
        const urls = payload.urls.map((u) => u.startsWith("http") ? u : `https://${process.env.EXPO_PUBLIC_DOMAIN}${u}`);
        const cols = urls.length === 1 ? 1 : 2;
        const tileSize = (Math.min(screenW * 0.72, 280) - (cols - 1) * 4) / cols;
        return (
          <Pressable
            onLongPress={onLongPress}
            delayLongPress={250}
            style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, { padding: 6 }]}
          >
            {ReplyQuote && <View style={{ paddingHorizontal: 2 }}>{ReplyQuote}</View>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, width: tileSize * cols + (cols - 1) * 4 }}>
              {urls.map((u, i) => (
                <Pressable key={i} onPress={() => setFullscreen(true)} onLongPress={onLongPress}>
                  <Image source={{ uri: u }} style={{ width: tileSize, height: tileSize, borderRadius: 8 }} contentFit="cover" />
                </Pressable>
              ))}
            </View>
            {payload.caption ? (
              <LinkifiedText
                text={payload.caption}
                baseStyle={[styles.bubbleText, isMine ? styles.bubbleTextMine : styles.bubbleTextTheirs, { paddingHorizontal: 6, paddingTop: 6 }]}
                linkColor={isMine ? "#BBDEFB" : "#1A237E"}
              />
            ) : null}
            <View style={[styles.timeTick, { paddingRight: 6 }]}>
              <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
                {formatTime(msg.timestamp)}
              </Text>
              <SeenTick isSeen={msg.isSeen} isMine={isMine} />
            </View>
            <Modal visible={fullscreen} transparent animationType="fade" onRequestClose={() => setFullscreen(false)}>
              <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.97)" }}>
                <Pressable style={{ position: "absolute", top: 48, right: 20, zIndex: 10, padding: 10, backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 24 }} onPress={() => setFullscreen(false)}>
                  <Feather name="x" size={24} color="#fff" />
                </Pressable>
                <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false}>
                  {urls.map((u, i) => (
                    <View key={i} style={{ width: screenW, height: screenH, justifyContent: "center", alignItems: "center" }}>
                      <Image source={{ uri: u }} style={{ width: screenW, height: screenH * 0.85 }} contentFit="contain" />
                    </View>
                  ))}
                </ScrollView>
              </View>
            </Modal>
          </Pressable>
        );
      })()}

      {msg.type === "image" && (
        <>
          <Pressable
            style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleMedia]}
            onPress={() => setFullscreen(true)}
            onLongPress={onLongPress}
            delayLongPress={250}
          >
            {ReplyQuote}
            <Image source={{ uri: mediaUrl }} style={styles.msgImage} contentFit="cover" />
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
              <Pressable
                style={{ position: "absolute", top: 48, left: 20, zIndex: 10, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 24 }}
                onPress={() => handleDownload("image")}
              >
                {downloading ? <ActivityIndicator size="small" color="#fff" /> : <Feather name="download" size={20} color="#fff" />}
                <Text style={{ color: "#fff", fontFamily: "Inter_600SemiBold", fontSize: 14 }}>Save to Gallery</Text>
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
        <Pressable
          onPress={() => handleDownload("pdf")}
          onLongPress={onLongPress}
          delayLongPress={250}
          disabled={downloading}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.pdfBubble]}
        >
          {ReplyQuote}
          <View style={styles.pdfRow}>
            <View style={[styles.pdfIconWrap, { backgroundColor: isMine ? "rgba(255,255,255,0.2)" : "#EEF0F8" }]}>
              {downloading ? (
                <ActivityIndicator size="small" color={isMine ? SEA.white : SEA.navyMid} />
              ) : (
                <Feather name="file-text" size={22} color={isMine ? SEA.white : SEA.navyMid} />
              )}
            </View>
            <View style={styles.pdfTextCol}>
              <Text
                style={[styles.pdfLabel, { color: isMine ? SEA.white : SEA.textPrimary }]}
                numberOfLines={2}
                ellipsizeMode="middle"
              >
                {displayFileName}
              </Text>

              {pdfDownloadPct !== null ? (
                <View style={{ marginTop: 8 }}>
                  <View style={{ height: 4, backgroundColor: isMine ? "rgba(255,255,255,0.25)" : "#CBD5E1", borderRadius: 2, overflow: "hidden" }}>
                    <View style={{ height: 4, width: `${pdfDownloadPct}%`, backgroundColor: isMine ? "#fff" : SEA.navyMid, borderRadius: 2 }} />
                  </View>
                  <Text style={{ color: isMine ? "rgba(255,255,255,0.8)" : SEA.textSecondary, fontSize: 11, marginTop: 3, fontFamily: "Inter_500Medium" }}>
                    Downloading… {pdfDownloadPct}%
                  </Text>
                </View>
              ) : (
                <Pressable
                  onPress={() => handleDownload("pdf")}
                  style={[styles.mediaBtnSmall, { paddingHorizontal: 12, paddingVertical: 6, marginTop: 8, backgroundColor: isMine ? "rgba(255,255,255,0.18)" : "#dbeafe", borderRadius: 8 }]}
                  disabled={downloading}
                >
                  <Feather name="download" size={13} color={isMine ? "#fff" : "#2563eb"} />
                  <Text style={[styles.mediaBtnSmallText, { color: isMine ? "#fff" : "#2563eb", fontWeight: "700" }]}>Download</Text>
                </Pressable>
              )}
            </View>
          </View>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </Pressable>
      )}

      {msg.type === "video" && (
        <Pressable
          onLongPress={onLongPress}
          delayLongPress={250}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleMedia]}
        >
          {ReplyQuote}
          <Pressable onPress={() => handleDownload("video")} onLongPress={onLongPress} delayLongPress={250} disabled={downloading}>
            <View style={styles.videoThumb}>
              {downloading ? (
                <ActivityIndicator size="large" color="#fff" />
              ) : (
                <>
                  <View style={styles.videoPlayOverlay}>
                    <Feather name="download" size={36} color="rgba(255,255,255,0.92)" />
                  </View>
                  <View style={{ position: "absolute", bottom: 8, left: 0, right: 0, alignItems: "center" }}>
                    <Text style={{ color: "rgba(255,255,255,0.85)", fontFamily: "Inter_600SemiBold", fontSize: 12 }}>Tap to Save</Text>
                  </View>
                </>
              )}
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
              <Pressable
                onPress={() => handleDownload("video")}
                style={[styles.mediaBtnSmall, { paddingHorizontal: 12, paddingVertical: 6, marginTop: 6, backgroundColor: isMine ? "rgba(255,255,255,0.18)" : "#dbeafe", borderRadius: 8 }]}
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
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} />
          </View>
        </Pressable>
      )}

      {msg.type === "voice" && (
        <Pressable
          onLongPress={onLongPress}
          delayLongPress={250}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs]}
        >
          {ReplyQuote}
          <Pressable onPress={playVoice} style={styles.voiceRow} disabled={loadingVoice}>
            <View style={[styles.playBtn, { backgroundColor: isMine ? "rgba(255,255,255,0.2)" : SEA.navyMid }]}>
              {loadingVoice ? (
                <ActivityIndicator size="small" color={SEA.white} />
              ) : (
                <Feather name={playing ? "square" : "play"} size={18} color={SEA.white} />
              )}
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
        </Pressable>
      )}
    </View>
  );
});

export default function ChatScreen() {
  const insets = useSafeAreaInsets();
  const { userId, userName } = useLocalSearchParams<{ userId: string; userName: string }>();
  const { user, token, apiBase } = useAuth();
  const { clearUnread, setActiveChatId } = useNotifications();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingType, setSendingType] = useState<"image" | "pdf" | "voice" | "video" | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [connected, setConnected] = useState(false);
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [otherUserPresence, setOtherUserPresence] = useState<PresenceData | null>(null);
  const [actionMsg, setActionMsg] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [replyTo, setReplyTo] = useState<ReplyTo | null>(null);
  const replyToRef = useRef<ReplyTo | null>(null);
  const flatListRef = useRef<FlatList<ListItem> | null>(null);
  const listItemsRef = useRef<ListItem[]>([]);
  const inputRef = useRef<TextInput>(null);
  const isProcessingQueueRef = useRef(false);
  const uploadXhrRef = useRef<XMLHttpRequest | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const uploadCancelledRef = useRef(false);
  const audioModeReadyRef = useRef(false);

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
    if (!userId) return;

    const chatId = getChatId(String(user.id), String(userId));
    const messagesRef = ref(rtdb, `/chats/${chatId}/messages`);
    setConnected(false);

    const unsubscribe = onValue(messagesRef, (snapshot) => {
      setConnected(true);
      const data = snapshot.val() as Record<string, any> | null;
      if (!data) {
        setMessages([]);
        return;
      }

      const msgs: Message[] = Object.entries(data)
        .map(([key, val]) => ({
          id: key,
          dbId: val.dbId ?? null,
          sender: String(val.sender),
          receiver: String(val.receiver),
          message: val.message as string,
          type: val.type as Message["type"],
          fileName: val.fileName ?? null,
          isSeen: val.isSeen ?? false,
          timestamp: val.timestamp as string,
          edited: val.edited ?? false,
          replyTo: val.replyTo ?? null,
        }))
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
        .reverse();

      setMessages(msgs);

      // Mark messages from the other person as seen in Firebase RTDB + REST API
      const unseenFromOther = msgs.filter(
        (m) => String(m.sender) === String(userId) && String(m.receiver) === String(user.id) && !m.isSeen
      );
      if (unseenFromOther.length > 0) {
        const rtdbUpdates: Record<string, boolean> = {};
        unseenFromOther.forEach((m) => {
          rtdbUpdates[`/chats/${chatId}/messages/${m.id}/isSeen`] = true;
        });
        update(ref(rtdb), rtdbUpdates).catch(() => {});

        const dbIds = unseenFromOther.map((m) => m.dbId).filter(Boolean) as number[];
        if (dbIds.length > 0) {
          fetch(`${apiBase}/messages/mark-seen`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ messageIds: dbIds, viewerId: String(user.id) }),
          }).catch(() => {});
        }
      }
    });

    return () => {
      unsubscribe();
      setConnected(false);
    };
  }, [token, user, userId, apiBase]);

  // ─── Presence listener for the other user ────────────────────────────────
  useEffect(() => {
    if (!userId) return;
    const presenceRef = ref(rtdb, `/presence/${userId}`);
    const unsub = onValue(presenceRef, (snap) => {
      const val = snap.val() as { online?: boolean; lastSeen?: number } | null;
      if (val) {
        setOtherUserPresence({ online: !!val.online, lastSeen: val.lastSeen ?? null });
      } else {
        setOtherUserPresence(null);
      }
    });
    return () => unsub();
  }, [userId]);
  // ─────────────────────────────────────────────────────────────────────────

  const processUploadQueue = useCallback(async () => {
    if (!user || !token || !userId) return;
    // Prevent concurrent queue processing — avoids duplicate uploads when
    // the useEffect and the Retry button fire at the same time.
    if (isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;
    try {
    const queue = await getUploadQueue();
    const myPending = queue.filter(
      (q) => q.senderId === String(user.id) && q.receiverId === String(userId)
    );
    if (myPending.length === 0) return;

    // Process each queued item using chunked upload — supports true resume
    for (const item of myPending) {
      setSending(true);
      setSendingType(item.fileType);
      setUploadProgress(null);
      let lastProgress: UploadProgress | null = null;
      try {
        const domain = process.env.EXPO_PUBLIC_DOMAIN!;
        const startChunk = item.uploadedChunks ?? 0;

        const abortCtrl = new AbortController();
        abortControllerRef.current = abortCtrl;

        const json = await uploadInChunks(
          domain,
          item.id,
          item.uri,
          item.fileName,
          item.fileType,
          token,
          (progress) => { setUploadProgress(progress); lastProgress = progress; },
          abortCtrl.signal,
          startChunk
        );

        abortControllerRef.current = null;
        setUploadProgress({ loaded: 100, total: 100, percent: 100 });

        const resolvedFileName = item.fileName || json.fileName || null;
        const chatId = item.chatId;
        const timestamp = item.timestamp;

        const newMsgRef = await push(ref(rtdb, `/chats/${chatId}/messages`), {
          sender: String(user.id),
          receiver: String(userId),
          message: json.url,
          type: item.fileType,
          fileName: resolvedFileName,
          isSeen: false,
          timestamp,
        });

        fetch(`${apiBase}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            sender: String(user.id),
            receiver: userId,
            message: json.url,
            type: item.fileType,
            fileName: resolvedFileName,
          }),
        }).then(async (res) => {
          if (res.ok && newMsgRef.key) {
            const apiMsg = await res.json();
            update(ref(rtdb, `/chats/${chatId}/messages/${newMsgRef.key}`), { dbId: apiMsg.id }).catch(() => {});
          }
        }).catch(() => {});

        await dequeueUpload(item.id);
        FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
      } catch (err) {
        abortControllerRef.current = null;
        const errMsg = err instanceof Error ? err.message : "Unknown error";
        const isCancelled = errMsg.includes("cancelled") || errMsg.includes("aborted");

        // Fall back to simple multipart upload for any failure
        if (!isCancelled) {
          try {
            const domain = process.env.EXPO_PUBLIC_DOMAIN!;
            const simpleUrl = `https://${domain}/api/media/upload`;
            const json = await uploadWithProgress(
              simpleUrl, item.uri, item.fileName, item.mimeType, item.fileType, token,
              (progress) => setUploadProgress(progress), uploadXhrRef
            );
            setUploadProgress({ loaded: 100, total: 100, percent: 100 });
            const resolvedFileName = item.fileName || json.fileName || null;
            const newMsgRef = await push(ref(rtdb, `/chats/${item.chatId}/messages`), {
              sender: String(user.id), receiver: String(userId),
              message: json.url, type: item.fileType,
              fileName: resolvedFileName, isSeen: false, timestamp: item.timestamp,
            });
            fetch(`${apiBase}/messages`, {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
              body: JSON.stringify({ sender: String(user.id), receiver: userId, message: json.url, type: item.fileType, fileName: resolvedFileName }),
            }).then(async (res) => {
              if (res.ok && newMsgRef.key) {
                const apiMsg = await res.json();
                update(ref(rtdb, `/chats/${item.chatId}/messages/${newMsgRef.key}`), { dbId: apiMsg.id }).catch(() => {});
              }
            }).catch(() => {});
            await dequeueUpload(item.id);
            FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
            continue;
          } catch (fallbackErr) {
            const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : "";
            const fallbackCancelled = fallbackMsg.includes("cancelled") || fallbackMsg.includes("aborted");
            await dequeueUpload(item.id);
            FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
            if (!fallbackCancelled) {
              Alert.alert(
                "Upload Failed",
                "The file could not be sent. Please check your connection and try again.",
                [{ text: "OK" }]
              );
            }
          }
        } else {
          await dequeueUpload(item.id);
          FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
        }
      } finally {
        setSending(false);
        setSendingType(null);
        setUploadProgress(null);
      }
    }
    } finally {
      isProcessingQueueRef.current = false;
    }
  }, [user, token, userId, apiBase]);

  const cancelUpload = useCallback(async () => {
    uploadCancelledRef.current = true;
    // Stop any in-flight chunk upload
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    // Stop any in-flight XHR
    if (uploadXhrRef.current) {
      uploadXhrRef.current.abort();
      uploadXhrRef.current = null;
    }
    // Remove ALL pending uploads for this chat from queue and delete temp files
    if (user && userId) {
      const queue = await getUploadQueue();
      const mine = queue.filter(
        (q) => q.senderId === String(user.id) && q.receiverId === String(userId)
      );
      for (const item of mine) {
        await dequeueUpload(item.id);
        FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
      }
    }
    setSending(false);
    setSendingType(null);
    setUploadProgress(null);
    isProcessingQueueRef.current = false;
  }, [user, userId]);

  // NOTE: We deliberately do NOT clear the upload queue on mount.
  // Items that failed mid-upload (e.g. app killed during a chunked PDF send) need
  // to remain in the queue so processGlobalUploadQueue (in AuthContext) can resume
  // them from the last successful chunk on app re-foreground.

  const currentMessagesRef = useRef<Message[]>([]);
  useEffect(() => {
    currentMessagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (!user || !userId) return;
    const socketUrl = `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
    const socket = socketIO(socketUrl, {
      path: "/api/socket.io",
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 2000,
    });
    socket.on("connect", () => {
      socket.emit("join", String(user.id));
    });
    socket.on("message_deleted", ({ id: dbId }: { id: number }) => {
      const msg = currentMessagesRef.current.find((m) => m.dbId === dbId);
      if (msg) {
        const chatId = getChatId(String(user.id), String(userId));
        remove(ref(rtdb, `/chats/${chatId}/messages/${msg.id}`)).catch(() => {});
      }
    });
    socket.on("conversation_cleared", ({ user1, user2 }: { user1: string; user2: string }) => {
      const myId = String(user.id);
      const otherId = String(userId);
      const isOurs =
        (user1 === myId && user2 === otherId) || (user1 === otherId && user2 === myId);
      if (isOurs) {
        const chatId = getChatId(myId, otherId);
        remove(ref(rtdb, `/chats/${chatId}/messages`)).catch(() => {});
      }
    });
    return () => { socket.disconnect(); };
  }, [user, userId]);

  // Load locally-hidden IDs per chat
  useEffect(() => {
    if (!user || !userId) return;
    const chatKey = getChatId(String(user.id), String(userId));
    (async () => {
      try {
        const h = await AsyncStorage.getItem(`hidden_msgs:${chatKey}`);
        if (h) setHiddenIds(new Set(JSON.parse(h)));
      } catch {}
    })();
  }, [user, userId]);

  const persistSet = useCallback(async (key: "hidden_msgs", set: Set<string>) => {
    if (!user || !userId) return;
    const chatKey = getChatId(String(user.id), String(userId));
    try {
      await AsyncStorage.setItem(`${key}:${chatKey}`, JSON.stringify([...set]));
    } catch {}
  }, [user, userId]);

  const hideForMe = useCallback((m: Message) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.add(String(m.id));
      persistSet("hidden_msgs", next);
      return next;
    });
  }, [persistSet]);

  const startReply = useCallback((m: Message) => {
    const r: ReplyTo = {
      id: String(m.id),
      snippet: buildReplySnippet(m),
      type: m.type,
      sender: String(m.sender),
    };
    setReplyTo(r);
    replyToRef.current = r;
    setEditingMsg(null);
    inputRef.current?.focus();
  }, []);

  useEffect(() => { replyToRef.current = replyTo; }, [replyTo]);

  const scrollToMessage = useCallback((mid: string) => {
    // Find index in current listItems and scroll to it
    const idx = listItemsRef.current.findIndex(
      (it) => it.kind === "msg" && String(it.msg.id) === String(mid)
    );
    if (idx >= 0) {
      try { flatListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.5 }); } catch {}
    }
  }, []);

  const deleteForEveryone = useCallback(async (m: Message) => {
    if (!user) return;
    try {
      const chatId = getChatId(String(user.id), String(userId));
      await remove(ref(rtdb, `/chats/${chatId}/messages/${m.id}`));
      if (m.dbId) {
        fetch(`${apiBase}/messages/${m.dbId}?sender=${user.id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
    } catch (err) {
      Alert.alert("Failed", "Could not delete message.");
    }
  }, [user, userId, apiBase, token]);

  const startEdit = useCallback((m: Message) => {
    if (m.type !== "text") return;
    setEditingMsg(m);
    setText(m.message);
    inputRef.current?.focus();
  }, []);

  const copyMessageText = useCallback(async (m: Message) => {
    let toCopy = m.message;
    if (m.type === "images") {
      const p = parseImagesPayload(m.message);
      toCopy = p?.caption ?? "";
    } else if (m.type !== "text") {
      toCopy = m.message;
    }
    if (!toCopy) return;
    await Clipboard.setStringAsync(toCopy);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, []);

  const isMineLocal = (m: Message) => String(m.sender) === String(user?.id);

  const sendText = async () => {
    if (!text.trim() || !user) return;
    const msg = text.trim();

    // Edit mode: update existing message
    if (editingMsg) {
      const target = editingMsg;
      setText("");
      setEditingMsg(null);
      setSending(true);
      try {
        const chatId = getChatId(String(user.id), String(userId));
        const fbKey = String(target.id);
        await update(ref(rtdb, `/chats/${chatId}/messages/${fbKey}`), {
          message: msg,
          edited: true,
        });
        if (target.dbId) {
          fetch(`${apiBase}/messages/${target.dbId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ sender: String(user.id), message: msg }),
          }).catch(() => {});
        }
      } finally {
        setSending(false);
      }
      return;
    }

    setText("");
    const currentReply = replyTo;
    setReplyTo(null);
    setSending(true);
    try {
      const chatId = getChatId(String(user.id), String(userId));
      const timestamp = new Date().toISOString();

      const fbPayload: Record<string, unknown> = {
        sender: String(user.id),
        receiver: String(userId),
        message: msg,
        type: "text",
        fileName: null,
        isSeen: false,
        timestamp,
      };
      if (currentReply) fbPayload.replyTo = currentReply;

      // 1. Write to Firebase Realtime Database for live delivery
      const newMsgRef = await push(ref(rtdb, `/chats/${chatId}/messages`), fbPayload);

      // 2. Call existing API for push notification + admin panel record
      fetch(`${apiBase}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sender: String(user.id), receiver: userId, message: msg, type: "text", ...(currentReply ? { replyTo: currentReply } : {}) }),
      }).then(async (res) => {
        if (res.ok && newMsgRef.key) {
          const apiMsg = await res.json();
          update(ref(rtdb, `/chats/${chatId}/messages/${newMsgRef.key}`), { dbId: apiMsg.id }).catch(() => {});
        }
      }).catch(() => {});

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
    if (isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;
    uploadCancelledRef.current = false;
    setSending(true);
    setSendingType(fileType);
    // Show 1% immediately so user sees progress has started
    setUploadProgress({ loaded: 0, total: 100, percent: 1 });

    const chatId = getChatId(String(user.id), String(userId));
    const timestamp = new Date().toISOString();
    const domain = process.env.EXPO_PUBLIC_DOMAIN!;
    // Files >= this size go through the chunked + resumable + persistent-queue path,
    // so they survive app backgrounding / screen lock / network blips. Smaller files
    // use a simple XHR multipart for fast first-byte response and accurate progress.
    const SIMPLE_UPLOAD_THRESHOLD = 2 * 1024 * 1024;

    // Stable upload id used by the resumable chunk endpoint AND the persistent queue
    const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const queuedAtRef = { current: false };

    try {
      // Check file size to decide upload strategy
      let fileSize = 0;
      try {
        const info = await FileSystem.getInfoAsync(uri, { size: true });
        fileSize = (info as any).size ?? 0;
      } catch {}

      const useSimple = fileSize < SIMPLE_UPLOAD_THRESHOLD || fileSize === 0;
      let json: { url: string; fileName: string };

      const uploadUrl = `https://${domain}/api/media/upload`;

      if (useSimple) {
        // Fast path for tiny files: XHR multipart for instant progress events
        json = await uploadWithProgress(
          uploadUrl, uri, name, mimeType, fileType, token ?? "",
          (progress) => setUploadProgress(progress), uploadXhrRef
        );
      } else {
        // Large file path: upload directly to Firebase Storage (no Replit proxy
        // hops, no body-size limits, native resumable uploads). On any failure
        // we fall back to the chunked-to-API path which also supports resume.
        //
        // Persist to AsyncStorage queue first — if the OS kills us mid-upload,
        // processGlobalUploadQueue (in AuthContext) will retry on re-foreground.
        await enqueueUpload({
          id: uploadId,
          uri,
          fileName: name,
          mimeType,
          fileType,
          senderId: String(user.id),
          receiverId: String(userId),
          chatId,
          rtdbKey: null,
          timestamp,
          uploadedChunks: 0,
          totalChunks: Math.ceil(fileSize / CHUNK_SIZE),
        });
        queuedAtRef.current = true;

        const abortCtrl = new AbortController();
        abortControllerRef.current = abortCtrl;

        // Show sticky progress notification so the user sees the upload is alive
        // even if they switch apps or lock their screen.
        showUploadNotification(uploadId, name, 1).catch(() => {});

        const onProg = (progress: UploadProgress) => {
          setUploadProgress(progress);
          showUploadNotification(uploadId, name, progress.percent).catch(() => {});
        };

        try {
          // PRIMARY PATH: native streaming multipart upload via expo-file-system.
          //
          // Why this is the only sane choice for mobile file uploads:
          // - File is streamed from disk to socket by NATIVE code. JS heap usage
          //   stays at ~0 MB regardless of file size (we used to OOM at ~250 MB
          //   with the base64+JSON chunked approach, which is why uploads were
          //   sticking at 1%).
          // - Native HTTP keeps the socket open during brief JS pauses.
          // - Real-time progress callbacks at ~100 ms intervals, calculated from
          //   actual bytes-on-the-wire (not estimated from chunk completion).
          // - Single multipart POST → no chunk-assembly server overhead.
          json = await uploadFileNative(
            domain,
            uri,
            name,
            fileType,
            mimeType,
            token ?? "",
            onProg,
            abortCtrl.signal
          );
        } catch (nativeErr) {
          const nmsg = nativeErr instanceof Error ? nativeErr.message : "";
          if (nmsg.includes("cancelled")) throw nativeErr;

          // FALLBACK 1: chunked-to-API. Used if the native upload errored mid-way
          // (e.g. genuine connection loss) — the chunked path supports byte-level
          // resume so a retry doesn't restart from zero. Note: with a 2 MB chunk
          // size and only 3-way parallelism, JS heap pressure stays under 15 MB.
          try {
            json = await uploadInChunks(
              domain,
              uploadId,
              uri,
              name,
              fileType,
              token ?? "",
              (progress) => {
                onProg(progress);
                const totalChunks = Math.ceil(fileSize / CHUNK_SIZE);
                const doneChunks = Math.floor((progress.percent / 100) * totalChunks);
                updateUploadChunks(uploadId, doneChunks, totalChunks).catch(() => {});
              },
              abortCtrl.signal,
              0
            );
          } catch (chunkErr) {
            const cmsg = chunkErr instanceof Error ? chunkErr.message : "";
            if (cmsg.includes("cancelled")) throw chunkErr;

            // FALLBACK 2: Firebase Storage (works only if our API server is down).
            const fb = await uploadToFirebaseStorage(
              uri, uploadId, name, fileType, mimeType, onProg, abortCtrl.signal
            );
            json = { url: fb.url, fileName: fb.fileName };
          }
        }

        abortControllerRef.current = null;
      }

      // If user cancelled while upload was in flight, don't send the message
      if (uploadCancelledRef.current) return;

      setUploadProgress({ loaded: 100, total: 100, percent: 100 });
      const resolvedFileName = name || json.fileName || null;
      const currentReply = replyToRef.current;
      replyToRef.current = null;
      setReplyTo(null);

      const fbBody: Record<string, unknown> = {
        sender: String(user.id),
        receiver: String(userId),
        message: json.url,
        type: fileType,
        fileName: resolvedFileName,
        isSeen: false,
        timestamp,
      };
      if (currentReply) fbBody.replyTo = currentReply;

      const newMsgRef = await push(ref(rtdb, `/chats/${chatId}/messages`), fbBody);

      fetch(`${apiBase}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          sender: String(user.id),
          receiver: userId,
          message: json.url,
          type: fileType,
          fileName: resolvedFileName,
          ...(currentReply ? { replyTo: currentReply } : {}),
        }),
      }).then(async (res) => {
        if (res.ok && newMsgRef.key) {
          const apiMsg = await res.json() as { id: number };
          update(ref(rtdb, `/chats/${chatId}/messages/${newMsgRef.key}`), { dbId: apiMsg.id }).catch(() => {});
        }
      }).catch(() => {});

      // Upload + send succeeded — clean up queue + notification
      if (queuedAtRef.current) {
        await dequeueUpload(uploadId).catch(() => {});
        clearUploadNotification(uploadId).catch(() => {});
        showUploadCompleteNotification(uploadId, name).catch(() => {});
      }
    } catch (err) {
      abortControllerRef.current = null;
      uploadXhrRef.current?.abort();
      uploadXhrRef.current = null;
      const errMsg = err instanceof Error ? err.message : "";
      const isCancelled = errMsg.includes("cancelled") || errMsg.includes("aborted");

      if (queuedAtRef.current) {
        // Failure: leave the item in the queue so processGlobalUploadQueue can resume
        // it from the last good chunk when the app comes back to the foreground.
        // On explicit cancel, remove it.
        if (isCancelled) {
          await dequeueUpload(uploadId).catch(() => {});
          clearUploadNotification(uploadId).catch(() => {});
        }
        // Network error: keep queued, just clear the in-app notification
        // (processGlobalUploadQueue will re-show it).
      }

      // Do NOT show a blocking modal on transient network/pause errors — the file
      // is still in the persistent queue and will be retried automatically by:
      //   1. The 15-second in-foreground retry loop in AuthContext
      //   2. The AppState 'active' handler when the app comes back to foreground
      //   3. The expo-background-fetch task when the OS wakes us
      // Showing an alert here interrupts the auto-resume and confuses the user.
      // The sticky upload notification stays visible so the user knows it's pending.
    } finally {
      setSending(false);
      setSendingType(null);
      setUploadProgress(null);
      isProcessingQueueRef.current = false;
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
      quality: 0.4,
      allowsMultipleSelection: true,
      selectionLimit: 10,
    });
    if (result.canceled || result.assets.length === 0) return;
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

    // Single image with no caption: keep legacy "image" type for backward compatibility
    if (result.assets.length === 1 && !text.trim()) {
      const asset = result.assets[0];
      await uploadAndSend(asset.uri, "image", asset.fileName ?? "image.jpg", asset.mimeType ?? "image/jpeg");
      return;
    }

    // Multi-image: upload all, then send as single bundled "images" message with optional caption
    if (!user || isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;
    uploadCancelledRef.current = false;
    setSending(true);
    setSendingType("image");
    setUploadProgress({ loaded: 0, total: 100, percent: 1 });
    const caption = text.trim();
    setText("");
    const currentReply = replyToRef.current;
    replyToRef.current = null;
    setReplyTo(null);
    const domain = process.env.EXPO_PUBLIC_DOMAIN!;
    const uploadUrl = `https://${domain}/api/media/upload`;
    const urls: string[] = [];
    const names: string[] = [];
    try {
      for (let i = 0; i < result.assets.length; i++) {
        if (uploadCancelledRef.current) break;
        const asset = result.assets[i];
        const fname = asset.fileName ?? `image_${i + 1}.jpg`;
        const json = await uploadWithProgress(
          uploadUrl,
          asset.uri,
          fname,
          asset.mimeType ?? "image/jpeg",
          "image",
          token ?? "",
          (p) => {
            const overallPct = Math.round(((i + p.percent / 100) / result.assets.length) * 100);
            setUploadProgress({ loaded: overallPct, total: 100, percent: overallPct });
          },
          uploadXhrRef
        );
        urls.push(json.url);
        names.push(json.fileName);
      }
      if (urls.length === 0) return;

      const chatId = getChatId(String(user.id), String(userId));
      const timestamp = new Date().toISOString();
      const payload: ImagesPayload = { urls, names, ...(caption ? { caption } : {}) };
      const messageBody = JSON.stringify(payload);

      const fbImagesBody: Record<string, unknown> = {
        sender: String(user.id),
        receiver: String(userId),
        message: messageBody,
        type: "images",
        fileName: null,
        isSeen: false,
        timestamp,
      };
      if (currentReply) fbImagesBody.replyTo = currentReply;

      const newMsgRef = await push(ref(rtdb, `/chats/${chatId}/messages`), fbImagesBody);

      fetch(`${apiBase}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          sender: String(user.id),
          receiver: userId,
          message: messageBody,
          type: "images",
          ...(currentReply ? { replyTo: currentReply } : {}),
        }),
      }).then(async (res) => {
        if (res.ok && newMsgRef.key) {
          const apiMsg = await res.json();
          update(ref(rtdb, `/chats/${chatId}/messages/${newMsgRef.key}`), { dbId: apiMsg.id }).catch(() => {});
        }
      }).catch(() => {});
    } catch (err) {
      Alert.alert("Upload Failed", err instanceof Error ? err.message : "Could not send images.");
    } finally {
      setSending(false);
      setSendingType(null);
      setUploadProgress(null);
      isProcessingQueueRef.current = false;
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
    const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      let finalUri = asset.uri;
      const cacheDir = FileSystem.cacheDirectory;
      if (cacheDir && !asset.uri.startsWith("file://")) {
        try {
          const ext = asset.name.split(".").pop()?.toLowerCase() ?? "pdf";
          const destUri = `${cacheDir}sea_doc_${Date.now()}.${ext}`;
          await FileSystem.copyAsync({ from: asset.uri, to: destUri });
          finalUri = destUri;
        } catch {
        }
      }
      await uploadAndSend(finalUri, "pdf", asset.name, asset.mimeType ?? "application/octet-stream");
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

  const isMine = useCallback((msg: Message) => String(msg.sender) === String(user?.id), [user?.id]);

  const listItems = useMemo<ListItem[]>(() => {
    const result: ListItem[] = [];
    let lastDateStr = "";
    for (const msg of messages) {
      if (hiddenIds.has(String(msg.id))) continue;
      const d = new Date(msg.timestamp);
      const dateStr = d.toDateString();
      if (dateStr !== lastDateStr) {
        result.push({ kind: "sep", label: formatDateLabel(d), key: `sep_${msg.id}_${dateStr}` });
        lastDateStr = dateStr;
      }
      result.push({ kind: "msg", msg });
    }
    return result;
  }, [messages, hiddenIds]);

  const renderChatItem = useCallback(({ item }: { item: ListItem }) =>
    item.kind === "sep" ? (
      <View style={styles.dateSep}>
        <View style={styles.dateSepLine} />
        <Text style={styles.dateSepText}>{item.label}</Text>
        <View style={styles.dateSepLine} />
      </View>
    ) : (
      <SwipeToReply onReply={() => startReply(item.msg)}>
        <MessageBubble
          msg={item.msg}
          isMine={isMine(item.msg)}
          apiBase={apiBase}
          onLongPress={() => setActionMsg(item.msg)}
          onReplyPress={scrollToMessage}
          myId={String(user?.id ?? "")}
          otherName={userName ?? ""}
        />
      </SwipeToReply>
    ),
  [isMine, apiBase, scrollToMessage, startReply, user?.id, userName]);

  useEffect(() => { listItemsRef.current = listItems; }, [listItems]);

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
            <Text style={styles.headerName} numberOfLines={1}>{userName}</Text>
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, {
                backgroundColor: otherUserPresence?.online ? "#4CAF50" : "#9E9E9E"
              }]} />
              <Text style={styles.headerStatus}>
                {otherUserPresence?.online
                  ? "Online"
                  : otherUserPresence
                    ? formatLastSeen(otherUserPresence.lastSeen)
                    : connected ? "Offline" : "Connecting..."}
              </Text>
            </View>
          </View>
        </View>
      </LinearGradient>

      <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={0}>
        <FlatList
          ref={flatListRef}
          data={listItems}
          keyExtractor={(item) => item.kind === "msg" ? item.msg.id.toString() : item.key}
          renderItem={renderChatItem}
          inverted
          contentContainerStyle={styles.messageList}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          maxToRenderPerBatch={10}
          windowSize={10}
          initialNumToRender={20}
          removeClippedSubviews={Platform.OS !== "web"}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <Feather name="message-circle" size={40} color={SEA.textLight} />
              <Text style={styles.emptyChatText}>No messages yet</Text>
              <Text style={styles.emptyChatSub}>Say hello!</Text>
            </View>
          }
        />

        {sendingType && (
          <View style={[styles.sendingBanner, { borderTopWidth: 2, borderTopColor: SEA.navyMid, paddingVertical: 10 }]}>
            <ActivityIndicator size="small" color={SEA.navyMid} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <Text style={styles.sendingBannerText}>
                  {sendingType === "image" ? "Sending image" :
                   sendingType === "video" ? "Sending video" :
                   sendingType === "pdf" ? "Sending file" :
                   "Sending voice note"}
                </Text>
                <Text style={{ fontFamily: "Inter_700Bold", fontSize: 14, color: SEA.navyMid }}>
                  {uploadProgress ? `${uploadProgress.percent}%` : "1%"}
                </Text>
              </View>
              <View style={styles.progressBar}>
                <View style={[styles.progressFill, { width: uploadProgress ? `${uploadProgress.percent}%` : "1%" }]} />
              </View>
            </View>
            <Pressable
              onPress={cancelUpload}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "#dc2626", borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, marginLeft: 8 }}
              hitSlop={8}
            >
              <Feather name="x" size={13} color="#fff" />
              <Text style={{ color: "#fff", fontFamily: "Inter_600SemiBold", fontSize: 12 }}>Cancel</Text>
            </Pressable>
          </View>
        )}

        {replyTo && !editingMsg && (
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "#E8EAF6", borderTopWidth: 1, borderTopColor: "#C5CAE9", borderLeftWidth: 3, borderLeftColor: SEA.navyMid }}>
            <Feather name="corner-up-left" size={14} color={SEA.navyMid} />
            <View style={{ marginLeft: 8, flex: 1 }}>
              <Text style={{ color: SEA.navyMid, fontFamily: "Inter_600SemiBold", fontSize: 12 }} numberOfLines={1}>
                Replying to message
              </Text>
              <Text style={{ color: SEA.textSecondary, fontFamily: "Inter_400Regular", fontSize: 12 }} numberOfLines={1}>
                {replyTo.snippet}
              </Text>
            </View>
            <Pressable onPress={() => setReplyTo(null)} hitSlop={8}>
              <Feather name="x" size={16} color={SEA.navyMid} />
            </Pressable>
          </View>
        )}

        {editingMsg && (
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 8, backgroundColor: "#FEF3C7", borderTopWidth: 1, borderTopColor: "#FDE68A" }}>
            <Feather name="edit-2" size={14} color="#92400E" />
            <Text style={{ marginLeft: 8, flex: 1, color: "#92400E", fontFamily: "Inter_500Medium", fontSize: 13 }} numberOfLines={1}>
              Editing message
            </Text>
            <Pressable onPress={() => { setEditingMsg(null); setText(""); }} hitSlop={8}>
              <Feather name="x" size={16} color="#92400E" />
            </Pressable>
          </View>
        )}

        <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <Pressable onPress={pickImage} style={styles.actionBtn} hitSlop={8} disabled={!!editingMsg}>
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

      <Modal
        visible={!!actionMsg}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMsg(null)}
      >
        <Pressable
          onPress={() => setActionMsg(null)}
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" }}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{ backgroundColor: "#fff", borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingTop: 8, paddingBottom: insets.bottom + 12 }}
          >
            <View style={{ alignItems: "center", paddingVertical: 6 }}>
              <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: "#E2E8F0" }} />
            </View>
            {actionMsg && (() => {
              const m = actionMsg;
              const mine = isMineLocal(m);
              const isText = m.type === "text";
              const hasCopyable = isText || (m.type === "images" && !!parseImagesPayload(m.message)?.caption);
              const items: { icon: keyof typeof Feather.glyphMap; label: string; danger?: boolean; onPress: () => void }[] = [];
              if (hasCopyable) {
                items.push({ icon: "copy", label: "Copy", onPress: () => copyMessageText(m) });
              }
              if (mine && isText) {
                items.push({ icon: "edit-2", label: "Edit", onPress: () => startEdit(m) });
              }
              items.push({
                icon: "corner-up-left",
                label: "Reply",
                onPress: () => startReply(m),
              });
              items.push({
                icon: "eye-off",
                label: "Delete for me",
                onPress: () => hideForMe(m),
              });
              if (mine) {
                items.push({
                  icon: "trash-2",
                  label: "Delete for everyone",
                  danger: true,
                  onPress: () => {
                    Alert.alert("Delete for everyone?", "This message will be removed for both of you.", [
                      { text: "Cancel", style: "cancel" },
                      { text: "Delete", style: "destructive", onPress: () => deleteForEveryone(m) },
                    ]);
                  },
                });
              }
              return items.map((it) => (
                <Pressable
                  key={it.label}
                  onPress={() => { setActionMsg(null); setTimeout(() => it.onPress(), 50); }}
                  style={({ pressed }) => [{ flexDirection: "row", alignItems: "center", paddingHorizontal: 22, paddingVertical: 14 }, pressed && { backgroundColor: "#F1F5F9" }]}
                >
                  <Feather name={it.icon} size={20} color={it.danger ? "#dc2626" : SEA.navyMid} />
                  <Text style={{ marginLeft: 16, fontSize: 15, fontFamily: "Inter_500Medium", color: it.danger ? "#dc2626" : SEA.textPrimary }}>
                    {it.label}
                  </Text>
                </Pressable>
              ));
            })()}
          </Pressable>
        </Pressable>
      </Modal>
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
  progressBar: {
    height: 6, backgroundColor: "#CBD5E1", borderRadius: 3, marginTop: 5, overflow: "hidden",
  },
  progressFill: {
    height: 6, backgroundColor: SEA.navyMid, borderRadius: 3,
  },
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
