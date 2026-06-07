import { Feather } from "@expo/vector-icons";
import { Audio } from "expo-av";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as Print from "expo-print";
import { LinearGradient } from "expo-linear-gradient";
import * as MediaLibrary from "expo-media-library";
import * as IntentLauncher from "expo-intent-launcher";
import * as Notifications from "expo-notifications";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useTheme, type FontSize } from "@/contexts/ThemeContext";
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
import { onDisconnect, onValue, push, ref, remove, update } from "firebase/database";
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
import { uploadToFirebaseStorageNative as uploadToFirebaseStorage } from "@/lib/firebaseStorageUploadNative";
import { uploadFileNative } from "@/lib/nativeUpload";
import {
  startUpload as umStartUpload,
  cancelUpload as umCancelUpload,
  subscribe as umSubscribe,
  type ActiveUpload,
} from "@/lib/uploadManager";

import SEA from "@/constants/colors";
import { buildPushPreview, sendChatPush } from "@/lib/pushNotify";
import { getChatId, rtdb } from "@/lib/firebase";
import { useAuth } from "@/contexts/AuthContext";
import { useNotifications } from "@/contexts/NotificationContext";
import ZoomableImageViewer from "@/components/ZoomableImageViewer";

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
  fileSize?: number | null;
  isSeen: boolean;
  timestamp: string;
  edited?: boolean;
  replyTo?: ReplyTo | null;
  reactions?: Record<string, string> | null;
}

// Humanize a byte count like 2_456_789 → "2.3 MB". Used in PDF/document bubbles
// so the recipient sees the file weight before tapping download (WhatsApp-style).
function formatFileSize(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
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
const MAX_PDF_PAGES = 30;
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
  // 12-hour clock with AM/PM (e.g. "2:45 PM") to match the WhatsApp /
  // tutor + student preference. `numeric` hour drops the leading zero so
  // it reads "2:45 PM" instead of "02:45 PM".
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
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

// WhatsApp-style ticks:
//   • Single grey ✓     → message sent locally but NOT yet delivered to server
//                          (offline / no network / write still in flight)
//   • Double grey ✓✓    → delivered to server (other device will receive it)
//   • Double blue  ✓✓    → seen by the recipient
function SeenTick({
  isSeen,
  isMine,
  isPending,
}: {
  isSeen: boolean;
  isMine: boolean;
  isPending: boolean;
}) {
  if (!isMine) return null;
  if (isPending) {
    return (
      <View style={tickStyles.wrap}>
        <Feather name="check" size={13} color="#94a3b8" />
      </View>
    );
  }
  const color = isSeen ? "#4FC3F7" : "#94a3b8";
  return (
    <View style={tickStyles.wrap}>
      <Feather name="check" size={13} color={color} style={tickStyles.tick1} />
      <Feather name="check" size={13} color={color} style={tickStyles.tick2} />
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
    await MediaLibrary.createAlbumAsync("SEA CHAT", asset, false).catch(() => {});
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
  isPending,
  onLongPress,
  onReplyPress,
  onReactionPress,
  myId,
  otherName,
}: {
  msg: Message;
  isMine: boolean;
  isPending: boolean;
  apiBase: string;
  onLongPress?: () => void;
  onReplyPress?: (replyId: string) => void;
  onReactionPress?: (emoji: string) => void;
  myId: string;
  otherName: string;
}) {
  const [playing, setPlaying] = useState(false);
  const [loadingVoice, setLoadingVoice] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [pdfDownloadPct, setPdfDownloadPct] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const soundRef = useRef<Audio.Sound | null>(null);
  const { width: screenW, height: screenH } = useWindowDimensions();
  // Pull active font scale + palette so the 3-dot menu's Small/Medium/Large
  // selector resizes message text and dark mode actually re-skins bubbles.
  // React.memo still works — context update forces re-render of subscribers.
  const { scale: scaleFont, colors: themeColors, mode: themeMode } = useTheme();
  const isDark = themeMode === "dark";
  // In dark mode, override the StyleSheet's light bubble bg/text via inline
  // styles. Light mode keeps the WhatsApp-style green/white bubbles + black text.
  const bubbleBgOverride = isDark
    ? { backgroundColor: isMine ? themeColors.bubbleMine : themeColors.bubbleTheirs }
    : null;
  const bubbleTextOverride = isDark
    ? { color: isMine ? themeColors.bubbleMineText : themeColors.bubbleTheirsText }
    : null;
  const bubbleTimeOverride = isDark
    ? { color: themeColors.textMuted }
    : null;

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
        borderLeftColor: isMine ? "#1e7e4a" : SEA.navyMid,
        backgroundColor: isMine ? "rgba(7, 94, 84, 0.10)" : "rgba(26,35,126,0.06)",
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
          color: isMine ? "#075E54" : SEA.navyMid,
        }}
      >
        {msg.replyTo.sender === myId ? "You" : (otherName || "Reply")}
      </Text>
      <Text
        numberOfLines={2}
        style={{
          fontSize: 12,
          fontFamily: "Inter_400Regular",
          color: isMine ? "#3b4a52" : SEA.textSecondary,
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
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, bubbleBgOverride]}
        >
          {ReplyQuote}
          <LinkifiedText
            text={filtered}
            baseStyle={[
              styles.bubbleText,
              isMine ? styles.bubbleTextMine : styles.bubbleTextTheirs,
              { fontSize: scaleFont(15), lineHeight: scaleFont(21) },
              bubbleTextOverride,
            ]}
            linkColor={linkColor}
          />
          {wasCensored && (
            <Text style={{ fontSize: 10, color: isMine ? "#5a6b73" : "#94a3b8", fontFamily: "Inter_400Regular", marginTop: 2 }}>
              Contact info is not allowed
            </Text>
          )}
          <View style={styles.timeTick}>
            {msg.edited && (
              <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride, { fontStyle: "italic", marginRight: 4 }]}>
                edited
              </Text>
            )}
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} isPending={isPending} />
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
            style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, bubbleBgOverride, { padding: 6 }]}
          >
            {ReplyQuote && <View style={{ paddingHorizontal: 2 }}>{ReplyQuote}</View>}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, width: tileSize * cols + (cols - 1) * 4 }}>
              {urls.map((u, i) => (
                <Pressable key={i} onPress={() => { setViewerIndex(i); setFullscreen(true); }} onLongPress={onLongPress}>
                  <Image source={{ uri: u }} style={{ width: tileSize, height: tileSize, borderRadius: 8 }} contentFit="cover" cachePolicy="memory-disk" transition={120} />
                </Pressable>
              ))}
            </View>
            {payload.caption ? (
              <LinkifiedText
                text={payload.caption}
                baseStyle={[
                  styles.bubbleText,
                  isMine ? styles.bubbleTextMine : styles.bubbleTextTheirs,
                  { paddingHorizontal: 6, paddingTop: 6, fontSize: scaleFont(15), lineHeight: scaleFont(21) },
                  bubbleTextOverride,
                ]}
                linkColor={isMine ? "#BBDEFB" : "#1A237E"}
              />
            ) : null}
            <View style={[styles.timeTick, { paddingRight: 6 }]}>
              <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride]}>
                {formatTime(msg.timestamp)}
              </Text>
              <SeenTick isSeen={msg.isSeen} isMine={isMine} isPending={isPending} />
            </View>
            <ZoomableImageViewer
              visible={fullscreen}
              urls={urls}
              initialIndex={viewerIndex}
              onClose={() => setFullscreen(false)}
            />
          </Pressable>
        );
      })()}

      {msg.type === "image" && (
        <>
          <Pressable
            style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleMedia, bubbleBgOverride]}
            onPress={() => setFullscreen(true)}
            onLongPress={onLongPress}
            delayLongPress={250}
          >
            {ReplyQuote}
            <Image source={{ uri: mediaUrl }} style={styles.msgImage} contentFit="cover" cachePolicy="memory-disk" transition={120} />
            <View style={styles.timeTick}>
              <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride, { marginTop: 4 }]}>
                {formatTime(msg.timestamp)}
              </Text>
              <SeenTick isSeen={msg.isSeen} isMine={isMine} isPending={isPending} />
            </View>
          </Pressable>
          <ZoomableImageViewer
            visible={fullscreen}
            urls={[mediaUrl]}
            onClose={() => setFullscreen(false)}
          />
        </>
      )}

      {msg.type === "pdf" && (
        <Pressable
          onPress={() => handleDownload("pdf")}
          onLongPress={onLongPress}
          delayLongPress={250}
          disabled={downloading}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.pdfBubble, bubbleBgOverride]}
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
                style={[
                  styles.pdfLabel,
                  {
                    // On light/white bubbles use a strong, high-contrast navy
                    // with bold weight so the filename reads cleanly against
                    // the cream-white background — the previous textPrimary
                    // looked washed out on bright Android displays.
                    color: isMine ? SEA.white : "#0B2E29",
                    fontFamily: "Inter_700Bold",
                    fontSize: scaleFont(14),
                    lineHeight: scaleFont(19),
                    letterSpacing: 0.1,
                  },
                ]}
                numberOfLines={2}
                ellipsizeMode="middle"
              >
                {displayFileName}
              </Text>
              {/* Meta line: "PDF · 2.4 MB" — WhatsApp-style, always visible so the
                  recipient knows the file weight before tapping. */}
              <Text
                style={{
                  color: isMine ? "rgba(255,255,255,0.75)" : "#475569",
                  fontSize: 11.5,
                  marginTop: 3,
                  fontFamily: "Inter_500Medium",
                  letterSpacing: 0.3,
                }}
                numberOfLines={1}
              >
                {(() => {
                  const ext = (displayFileName.split(".").pop() || "FILE").toUpperCase().slice(0, 4);
                  const sz = formatFileSize(msg.fileSize);
                  return sz ? `${ext} · ${sz}` : ext;
                })()}
              </Text>

              {pdfDownloadPct !== null ? (
                <View style={{ marginTop: 8 }}>
                  <View style={{ height: 4, backgroundColor: isMine ? "rgba(255,255,255,0.25)" : "#CBD5E1", borderRadius: 2, overflow: "hidden" }}>
                    <View style={{ height: 4, width: `${pdfDownloadPct}%`, backgroundColor: isMine ? SEA.accent : SEA.navyMid, borderRadius: 2 }} />
                  </View>
                  <Text style={{ color: isMine ? "rgba(255,255,255,0.8)" : SEA.textSecondary, fontSize: 11, marginTop: 3, fontFamily: "Inter_500Medium" }}>
                    Downloading… {pdfDownloadPct}%
                  </Text>
                </View>
              ) : (
                <Pressable
                  onPress={() => handleDownload("pdf")}
                  style={[styles.mediaBtnSmall, {
                    paddingHorizontal: 12, paddingVertical: 7, marginTop: 10, borderRadius: 8,
                    backgroundColor: isMine ? "rgba(243,156,31,0.95)" : SEA.navy,
                  }]}
                  disabled={downloading}
                >
                  <Feather name="download" size={13} color={isMine ? SEA.navy : SEA.white} />
                  <Text style={[styles.mediaBtnSmallText, { color: isMine ? SEA.navy : SEA.white, fontWeight: "700" }]}>Download</Text>
                </Pressable>
              )}
            </View>
          </View>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} isPending={isPending} />
          </View>
        </Pressable>
      )}

      {msg.type === "video" && (
        <Pressable
          onLongPress={onLongPress}
          delayLongPress={250}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, styles.bubbleMedia, bubbleBgOverride]}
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
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} isPending={isPending} />
          </View>
        </Pressable>
      )}

      {msg.type === "voice" && (
        <Pressable
          onLongPress={onLongPress}
          delayLongPress={250}
          style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleTheirs, bubbleBgOverride]}
        >
          {ReplyQuote}
          <Pressable onPress={playVoice} style={styles.voiceRow} disabled={loadingVoice}>
            {/* Voice controls are theme-aware: in LIGHT mode mine bubble is light
                green (#D9FDD3), so play btn / waveform / label must be DARK to be
                visible. In DARK mode mine bubble is navy, so they stay light. */}
            <View style={[styles.playBtn, {
              backgroundColor: isDark
                ? (isMine ? "rgba(255,255,255,0.2)" : SEA.navyMid)
                : (isMine ? SEA.navy : SEA.navyMid),
            }]}>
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
                      backgroundColor: isDark
                        ? (isMine ? "rgba(255,255,255,0.6)" : SEA.navyLight)
                        : (isMine ? "rgba(10,31,77,0.55)" : SEA.navyLight),
                    },
                  ]}
                />
              ))}
            </View>
            <Text style={[styles.voiceLabel, {
              color: isDark
                ? (isMine ? "rgba(255,255,255,0.8)" : SEA.textSecondary)
                : (isMine ? "#0B2E29" : SEA.textSecondary),
              fontWeight: "600",
            }]}>
              Voice
            </Text>
          </Pressable>
          <View style={styles.timeTick}>
            <Text style={[styles.bubbleTime, isMine ? styles.bubbleTimeMine : styles.bubbleTimeTheirs, bubbleTimeOverride]}>
              {formatTime(msg.timestamp)}
            </Text>
            <SeenTick isSeen={msg.isSeen} isMine={isMine} isPending={isPending} />
          </View>
        </Pressable>
      )}

      {msg.reactions && (() => {
        const counts: Record<string, number> = {};
        let mineEmoji = "";
        Object.entries(msg.reactions).forEach(([uid, emo]) => {
          if (!emo) return;
          counts[emo] = (counts[emo] || 0) + 1;
          if (String(uid) === String(myId)) mineEmoji = emo;
        });
        const entries = Object.entries(counts);
        if (entries.length === 0) return null;
        return (
          <View style={[styles.reactionRow, { justifyContent: isMine ? "flex-end" : "flex-start" }]}>
            {entries.map(([emo, count]) => (
              <Pressable
                key={emo}
                onPress={() => onReactionPress?.(emo)}
                style={[styles.reactionPill, mineEmoji === emo && styles.reactionPillMine]}
              >
                <Text style={{ fontSize: 13 }}>{emo}</Text>
                {count > 1 && <Text style={styles.reactionCount}>{count}</Text>}
              </Pressable>
            ))}
          </View>
        );
      })()}
    </View>
  );
});

export default function ChatScreen() {
  const insets = useSafeAreaInsets();
  const { userId, userName } = useLocalSearchParams<{ userId: string; userName: string }>();
  const { user, token, apiBase } = useAuth();
  const { clearUnread, setActiveChatId } = useNotifications();
  const [messages, setMessages] = useState<Message[]>([]);
  const [pins, setPins] = useState<Record<string, { snippet: string; type: string; sender: string; pinnedAt: string }>>({});
  const [otherTyping, setOtherTyping] = useState(false);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);
  // Floating "scroll to bottom" FAB visibility. True only when the user has
  // scrolled UP far enough from the newest message that they're clearly
  // reading older content — never shown while sitting at the bottom.
  const [showScrollFab, setShowScrollFab] = useState(false);
  // Tracks whether the user is currently pinned to (near) the bottom of the
  // chat. We use this to decide whether an incoming message should auto-scroll
  // (yes if pinned, no if they're reading older messages — yanking the view
  // would be hostile UX).
  const isAtBottomRef = useRef(true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendingType, setSendingType] = useState<"image" | "pdf" | "voice" | "video" | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [connected, setConnected] = useState(false);
  // Message IDs that have been pushed locally but not yet acked by the
  // Firebase server. Shown with a single grey tick (WhatsApp-style).
  const [pendingMsgIds, setPendingMsgIds] = useState<Set<string>>(new Set());

  const markPending = useCallback((id: string) => {
    setPendingMsgIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const clearPending = useCallback((id: string) => {
    setPendingMsgIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // Track a Firebase push() ThenableReference: add its id to pending and
  // clear when the server acks the write (or it fails).
  const trackPush = useCallback(
    (thenable: { key: string | null; then: (cb: () => void) => Promise<void> | { catch: (cb: (e: unknown) => void) => void } }) => {
      const id = thenable.key;
      if (!id) return;
      markPending(id);
      try {
        const p = thenable.then(() => clearPending(id));
        if (p && typeof (p as Promise<void>).catch === "function") {
          (p as Promise<void>).catch(() => clearPending(id));
        }
      } catch {
        clearPending(id);
      }
    },
    [markPending, clearPending],
  );
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [otherUserPresence, setOtherUserPresence] = useState<PresenceData | null>(null);
  const [actionMsg, setActionMsg] = useState<Message | null>(null);
  // 3-dot kebab menu (Dark/Light + Font Size) – persisted via ThemeContext
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const { mode: themeMode, fontSize, toggleMode, setFontSize, colors: themeColors, scale } = useTheme();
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

  // Active background uploads for THIS chat, mirrored from the module-level
  // UploadManager. Uploads continue running even when this screen unmounts —
  // the subscription just keeps the banner UI in sync while we're mounted.
  const [activeUploads, setActiveUploads] = useState<ActiveUpload[]>([]);

  // Local-only banner state for the multi-image batch flow (parallel uploads
  // that must be assembled into a single bundled "images" message, so they
  // can't go through the per-file UploadManager). Lives in component state
  // because it does not need to survive unmount — multi-image is a foreground
  // operation that aggregates and sends one message at the end.
  const multiUploadAbortRef = useRef<AbortController | null>(null);
  const [multiUpload, setMultiUpload] = useState<{ total: number; percent: number } | null>(null);
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const [preparingPdf, setPreparingPdf] = useState(false);
  useEffect(() => {
    if (!user || !userId) return;
    const myChatId = getChatId(String(user.id), String(userId));
    const unsub = umSubscribe((all) => {
      setActiveUploads(all.filter((u) => u.chatId === myChatId));
    });
    return unsub;
  }, [user, userId]);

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
          fileSize: typeof val.fileSize === "number" ? val.fileSize : null,
          isSeen: val.isSeen ?? false,
          timestamp: val.timestamp as string,
          edited: val.edited ?? false,
          replyTo: val.replyTo ?? null,
          reactions: val.reactions ?? null,
        }))
        // Strict ASCENDING by timestamp (oldest first, newest last). The
        // FlatList is NOT inverted, so the last item in `msgs` renders at
        // the visual bottom of the chat — exactly where new messages should
        // appear in WhatsApp-style chat. Do NOT .reverse() here; reversing
        // puts the newest message at index 0 which then renders at the TOP
        // of the screen (the previous bug).
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

      setMessages(msgs);

      // Mark messages from the other person as seen in Firebase RTDB + REST API
      const unseenFromOther = msgs.filter(
        (m) => String(m.sender) === String(userId) && String(m.receiver) === String(user.id) && !m.isSeen
      );
      if (unseenFromOther.length > 0) {
        // IMPORTANT: scope this multi-path update to the chat's messages node,
        // NOT to the database root. Under per-room security rules
        // (".write" on /chats/$roomId only) a write at root('/') is denied
        // even though every leaf in the patch lives under a permitted path.
        // By rooting the update at /chats/${chatId}/messages, each relative
        // key (`${m.id}/isSeen`) resolves inside the allowed roomId scope,
        // so the rule check passes.
        const rtdbUpdates: Record<string, boolean> = {};
        unseenFromOther.forEach((m) => {
          rtdbUpdates[`${m.id}/isSeen`] = true;
        });
        update(ref(rtdb, `/chats/${chatId}/messages`), rtdbUpdates).catch(() => {});

        const dbIds = unseenFromOther.map((m) => m.dbId).filter(Boolean) as number[];
        if (dbIds.length > 0) {
          void 0;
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
      // Legacy chunked-API queue is deprecated. New uploads go directly to
      // Firebase Storage from `uploadAndSend` and never enqueue. Drain any
      // stale items left from a previous app version so the UI doesn't show
      // ghost pending uploads.
      if (!user) return;
      if (isProcessingQueueRef.current) return;
      isProcessingQueueRef.current = true;
      try {
        const queue = await getUploadQueue();
        const mine = queue.filter(
          (q) => q.senderId === String(user.id) && q.receiverId === String(userId)
        );
        for (const item of mine) {
          await dequeueUpload(item.id).catch(() => {});
          FileSystem.deleteAsync(item.uri, { idempotent: true }).catch(() => {});
        }
      } finally {
        isProcessingQueueRef.current = false;
      }
    }, [user, userId]);

  const cancelUpload = useCallback(async (uploadId?: string) => {
    // Cancel a specific upload, or — if no id given — every active upload for
    // this chat (used when the user taps the single "Cancel" button on the
    // first-active banner; matches the old single-upload UX).
    if (uploadId) {
      umCancelUpload(uploadId);
    } else if (user && userId) {
      const myChatId = getChatId(String(user.id), String(userId));
      for (const u of activeUploads.filter((a) => a.chatId === myChatId)) {
        umCancelUpload(u.id);
      }
    }
    uploadCancelledRef.current = true;
    // Stop any in-flight chunk upload (legacy paths — voice notes)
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

  const toggleReaction = useCallback((m: Message, emoji: string) => {
    if (!user) return;
    const chatId = getChatId(String(user.id), String(userId));
    const myKey = String(user.id);
    if (m.reactions?.[myKey] === emoji) {
      remove(ref(rtdb, `/chats/${chatId}/messages/${m.id}/reactions/${myKey}`)).catch(() => {});
    } else {
      update(ref(rtdb, `/chats/${chatId}/messages/${m.id}/reactions`), { [myKey]: emoji }).catch(() => {});
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [user, userId]);

  const pinMessage = useCallback((m: Message) => {
    if (!user) return;
    const chatId = getChatId(String(user.id), String(userId));
    update(ref(rtdb, `/chats/${chatId}/pins`), {
      [m.id]: {
        snippet: buildReplySnippet(m),
        type: m.type,
        sender: String(m.sender),
        pinnedAt: new Date().toISOString(),
      },
    }).catch(() => {});
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  }, [user, userId]);

  const unpinMessage = useCallback((id: string) => {
    if (!user) return;
    const chatId = getChatId(String(user.id), String(userId));
    remove(ref(rtdb, `/chats/${chatId}/pins/${id}`)).catch(() => {});
  }, [user, userId]);

  const handleTyping = useCallback((t: string) => {
    setText(t);
    if (!user) return;
    const chatId = getChatId(String(user.id), String(userId));
    const myTypingRef = ref(rtdb, `/typing/${chatId}/${user.id}`);
    if (t.length > 0) {
      // Only write on the false→true transition to avoid a RTDB write per keystroke.
      if (!isTypingRef.current) {
        isTypingRef.current = true;
        update(ref(rtdb, `/typing/${chatId}`), { [String(user.id)]: true }).catch(() => {});
        // Clear the flag automatically if the app dies/disconnects before the
        // timeout or unmount cleanup runs — prevents a stuck "typing…" forever.
        onDisconnect(myTypingRef).remove().catch(() => {});
      }
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        isTypingRef.current = false;
        remove(myTypingRef).catch(() => {});
      }, 2500);
    } else if (isTypingRef.current) {
      isTypingRef.current = false;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      remove(myTypingRef).catch(() => {});
    }
  }, [user, userId]);

  useEffect(() => {
    if (!user || !userId) return;
    const chatId = getChatId(String(user.id), String(userId));
    const unsubPins = onValue(ref(rtdb, `/chats/${chatId}/pins`), (snap) => {
      setPins((snap.val() as Record<string, { snippet: string; type: string; sender: string; pinnedAt: string }>) ?? {});
    });
    const unsubTyping = onValue(ref(rtdb, `/typing/${chatId}/${userId}`), (snap) => {
      setOtherTyping(!!snap.val());
    });
    return () => {
      unsubPins();
      unsubTyping();
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      remove(ref(rtdb, `/typing/${chatId}/${user.id}`)).catch(() => {});
    };
  }, [user, userId]);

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

  // Smoothly jump to the very newest message at the bottom of the chat.
  // Used by (a) the floating FAB, (b) auto-scroll on initial load,
  // (c) auto-scroll when the local user sends a message, and (d) auto-scroll
  // when an incoming message arrives WHILE the user is already at the bottom.
  //
  // We double-rAF because FlatList lays out rows on the *next* frame after a
  // data prop change, and image / file bubbles can grow even later as their
  // content streams in. The second frame gives those late layouts a chance
  // to settle before we measure & scroll — otherwise on Android the scroll
  // can land 100–200 px short of the true bottom.
  const scrollToBottom = useCallback((animated = true) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try { flatListRef.current?.scrollToEnd({ animated }); } catch {}
      });
    });
  }, []);

  // Track the newest message id we've already auto-scrolled for, so the
  // effect below doesn't keep firing if the message list re-renders for
  // unrelated reasons (e.g. an isSeen flag flipping on an older message).
  const lastScrolledIdRef = useRef<string | null>(null);

  // Auto-scroll whenever a NEW message lands at the end of the list. The
  // rule mirrors WhatsApp's behaviour:
  //
  //   • If the latest message is one *I* sent  → always scroll (so the user
  //     never wonders where their just-sent bubble went, even if they were
  //     reading older messages).
  //   • If it's a message someone else sent    → only scroll if I'm already
  //     pinned near the bottom. Don't yank me away from older messages I'm
  //     reading; the floating FAB lets me jump down manually.
  //   • On the very first batch of messages    → scroll without animation
  //     so the chat opens "already at the bottom" instead of visibly
  //     scrolling down on mount.
  useEffect(() => {
    if (messages.length === 0) return;
    const newest = messages[messages.length - 1];
    const newestId = String(newest.id);
    if (lastScrolledIdRef.current === newestId) return;

    const isFirstBatch = lastScrolledIdRef.current === null;
    const sentByMe = String(newest.sender) === String(user?.id);

    if (isFirstBatch || sentByMe || isAtBottomRef.current) {
      scrollToBottom(!isFirstBatch);
      // After we force-scroll to bottom for my own message, the user IS at
      // the bottom — reflect that so the next received message auto-follows.
      if (sentByMe) isAtBottomRef.current = true;
    }
    lastScrolledIdRef.current = newestId;
  }, [messages, user?.id, scrollToBottom]);

  const deleteForEveryone = useCallback(async (m: Message) => {
    if (!user) return;
    try {
      const chatId = getChatId(String(user.id), String(userId));
      await remove(ref(rtdb, `/chats/${chatId}/messages/${m.id}`));
      if (m.dbId) {
        void 0;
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
          void 0;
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

      // 1. Write to Firebase Realtime Database for live delivery.
      //    push() returns synchronously with a key (.key) and a thenable
      //    that resolves when the server acks. We use that to flip the tick
      //    from single-grey (pending) → double-grey (delivered).
      const newMsgRef = push(ref(rtdb, `/chats/${chatId}/messages`), fbPayload);
      trackPush(newMsgRef);
      inputRef.current?.focus();

      // 2. Notify the recipient directly via Expo push (serverless — the API
      //    server can't see RTDB messages or mobile users' push tokens). Only
      //    fire AFTER the write is acked so we never send a "ghost" push for a
      //    message that failed to persist.
      newMsgRef
        .then(() =>
          sendChatPush(
            String(userId),
            user.displayName || "New Message",
            buildPushPreview("text", msg),
            { userId: String(user.id), userName: user.displayName },
          ),
        )
        .catch(() => {});
    } catch {
    } finally {
      setSending(false);
    }
  };

  const uploadAndSend = async (
    uri: string,
    fileType: "image" | "pdf" | "voice" | "video",
    name: string,
    mimeType: string,
    fileSize?: number,
  ) => {
    if (!user) return;
    // Fire-and-forget: hand the upload to the module-level UploadManager so
    // it survives this screen unmounting, app backgrounding, and screen lock.
    // We do NOT await — the manager streams the file natively, shows a
    // persistent OS notification with progress, and pushes the resulting
    // message to RTDB on its own. The active-uploads subscription above
    // keeps the in-chat banner in sync while we're mounted.
    const chatId = getChatId(String(user.id), String(userId));
    const currentReply = replyToRef.current;
    replyToRef.current = null;
    setReplyTo(null);

    umStartUpload({
      chatId,
      senderId: String(user.id),
      receiverId: String(userId),
      senderName: user.displayName,
      uri,
      fileName: name,
      fileType,
      mimeType,
      fileSize,
      replyTo: currentReply ?? undefined,
    });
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

    // Multi-image: hand off to the shared batch sender below.
    if (!user) return;
    const caption = text.trim();
    setText("");
    await uploadAndSendImageBatch(
      result.assets.map((asset, i) => ({
        uri: asset.uri,
        fileName: asset.fileName ?? `image_${i + 1}.jpg`,
        mimeType: asset.mimeType ?? "image/jpeg",
      })),
      caption,
    );
  };

  // Upload N images in PARALLEL (much faster than sequential), then assemble +
  // send a single bundled "images" message once they all complete. The whole
  // batch runs in the background — leaving the chat does NOT cancel it. Shared
  // by the gallery picker and the document scanner ("send as photos").
  const uploadAndSendImageBatch = async (
    items: { uri: string; fileName: string; mimeType: string }[],
    caption: string,
  ) => {
    if (!user || items.length === 0) return;
    const currentReply = replyToRef.current;
    replyToRef.current = null;
    setReplyTo(null);

    const chatId = getChatId(String(user.id), String(userId));
    const timestamp = new Date().toISOString();
    const tempIds = items.map((_, i) => `multi_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`);

    // Per-asset percent tracking → aggregate into one batch percent for the
    // banner. Each callback fires from native code ~10x/sec; we recompute
    // the average and update React state at most ~5x/sec via a throttle.
    const perPct = new Array(items.length).fill(0);
    const abortCtrl = new AbortController();
    multiUploadAbortRef.current = abortCtrl;
    setMultiUpload({ total: items.length, percent: 1 });

    let lastUiAt = 0;
    const updateBanner = () => {
      const now = Date.now();
      if (now - lastUiAt < 200) return;
      lastUiAt = now;
      const avg = Math.max(1, Math.round(perPct.reduce((a, b) => a + b, 0) / perPct.length));
      setMultiUpload({ total: items.length, percent: avg });
    };

    try {
      const results = await Promise.all(
        items.map((item, i) =>
          uploadToFirebaseStorage(
            item.uri,
            tempIds[i],
            item.fileName,
            "image",
            item.mimeType,
            (p) => {
              perPct[i] = p.percent;
              updateBanner();
            },
            abortCtrl.signal,
          ),
        ),
      );
      const urls = results.map((r) => r.url);
      const names = results.map((r) => r.fileName);
      if (urls.length === 0) return;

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

      await push(ref(rtdb, `/chats/${chatId}/messages`), fbImagesBody);

      void sendChatPush(
        String(userId),
        user.displayName || "New Message",
        buildPushPreview("images", ""),
        { userId: String(user.id), userName: user.displayName },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (!msg.toLowerCase().includes("cancel")) {
        Alert.alert("Upload Failed", msg || "Could not send images.");
      }
    } finally {
      multiUploadAbortRef.current = null;
      setMultiUpload(null);
    }
  };

  // Build a single PDF from a list of image URIs (one image per page) and send
  // it as a normal "pdf" message. Great for students sending homework: scan or
  // pick several photos and ship them as one tidy document.
  const sendImagesAsPdf = async (uris: string[], baseName: string) => {
    if (uris.length === 0) return;
    if (uris.length > MAX_PDF_PAGES) {
      Alert.alert("Too many pages", `Please use up to ${MAX_PDF_PAGES} images for a single PDF.`);
      return;
    }
    setPreparingPdf(true);
    try {
      // Process pages ONE AT A TIME (not Promise.all) and downscale each to a
      // compressed JPEG. This keeps peak memory to a single image — important on
      // mid-range phones / Expo Go — and normalizes HEIC/PNG/WebP gallery picks
      // to JPEG so every page renders reliably in the PDF.
      const pages: string[] = [];
      for (const u of uris) {
        const out = await ImageManipulator.manipulateAsync(
          u,
          [{ resize: { width: 1600 } }],
          { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: true },
        );
        const b64 = out.base64 ?? "";
        pages.push(
          `<div style="page-break-after:always;width:100%;height:100vh;display:flex;align-items:center;justify-content:center;">`
            + `<img src="data:image/jpeg;base64,${b64}" style="max-width:100%;max-height:100%;object-fit:contain;" /></div>`,
        );
      }
      const html = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>`
        + `<body style="margin:0;padding:0;background:#fff;">${pages.join("")}</body></html>`;
      const { uri: pdfUri } = await Print.printToFileAsync({ html, base64: false });

      let fileSize: number | undefined;
      try {
        const info = await FileSystem.getInfoAsync(pdfUri);
        if (info.exists && typeof (info as { size?: number }).size === "number") {
          fileSize = (info as { size: number }).size;
        }
      } catch {}

      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      await uploadAndSend(pdfUri, "pdf", `${baseName}.pdf`, "application/pdf", fileSize);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      Alert.alert("Couldn't create PDF", msg || "Something went wrong while building the PDF.");
    } finally {
      setPreparingPdf(false);
    }
  };

  // Scan flow: capture pages one-by-one with the camera, accumulating them,
  // then let the user send the batch as photos or as a single PDF.
  const scanDocument = async () => {
    setScanMenuOpen(false);
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Permission needed", "Allow camera access to scan documents.");
      return;
    }
    const uris: string[] = [];
    let keepScanning = true;
    while (keepScanning) {
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.5,
        allowsEditing: false,
      });
      if (!result.canceled && result.assets[0]) {
        uris.push(result.assets[0].uri);
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } else if (uris.length === 0) {
        return; // cancelled before scanning anything
      }
      keepScanning = await new Promise<boolean>((resolve) => {
        Alert.alert(
          `${uris.length} page${uris.length > 1 ? "s" : ""} scanned`,
          "Scan another page?",
          [
            { text: "Finish", style: "cancel", onPress: () => resolve(false) },
            { text: "Add page", onPress: () => resolve(true) },
          ],
          { cancelable: false },
        );
      });
    }
    if (uris.length === 0) return;

    Alert.alert(
      "Send scan",
      `${uris.length} page${uris.length > 1 ? "s" : ""} ready to send.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "As PDF",
          onPress: () => sendImagesAsPdf(uris, `Scan_${Date.now()}`),
        },
        {
          text: "As Photos",
          onPress: () => {
            const cap = text.trim();
            setText("");
            void uploadAndSendImageBatch(
              uris.map((u, i) => ({ uri: u, fileName: `scan_${i + 1}.jpg`, mimeType: "image/jpeg" })),
              cap,
            );
          },
        },
      ],
    );
  };

  // Convert existing gallery photos into a single PDF.
  const imagesToPdf = async () => {
    setScanMenuOpen(false);
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== "granted") {
      Alert.alert("Permission needed", "Allow access to your photos to make a PDF.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.5,
      allowsMultipleSelection: true,
      selectionLimit: 20,
    });
    if (result.canceled || result.assets.length === 0) return;
    await sendImagesAsPdf(result.assets.map((a) => a.uri), `Document_${Date.now()}`);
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
      // Capture file size so the recipient sees "X.X MB" in the PDF bubble
      // without first tapping download. DocumentPicker reports `size` already,
      // but it's optional — fall back to a filesystem stat.
      let fileSize: number | undefined = typeof asset.size === "number" ? asset.size : undefined;
      if (!fileSize) {
        try {
          const info = await FileSystem.getInfoAsync(finalUri);
          if (info.exists && typeof (info as { size?: number }).size === "number") {
            fileSize = (info as { size: number }).size;
          }
        } catch {}
      }
      await uploadAndSend(finalUri, "pdf", asset.name, asset.mimeType ?? "application/octet-stream", fileSize);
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
          isPending={isMine(item.msg) && pendingMsgIds.has(item.msg.id)}
          apiBase={apiBase}
          onLongPress={() => setActionMsg(item.msg)}
          onReplyPress={scrollToMessage}
          onReactionPress={(emoji) => toggleReaction(item.msg, emoji)}
          myId={String(user?.id ?? "")}
          otherName={userName ?? ""}
        />
      </SwipeToReply>
    ),
  [isMine, apiBase, scrollToMessage, startReply, toggleReaction, user?.id, userName, pendingMsgIds]);

  useEffect(() => { listItemsRef.current = listItems; }, [listItems]);

  return (
    <View style={[styles.container, { backgroundColor: themeColors.bg }]}>
      <LinearGradient colors={[themeColors.headerStart, themeColors.headerEnd]} style={[styles.header, { paddingTop: insets.top + 10 }]}>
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
                {otherTyping
                  ? "typing…"
                  : otherUserPresence?.online
                    ? "Online"
                    : otherUserPresence
                      ? formatLastSeen(otherUserPresence.lastSeen)
                      : connected ? "Offline" : "Connecting..."}
              </Text>
            </View>
          </View>
          {/* 3-dot kebab — opens Dark/Light + Font Size popover */}
          <Pressable
            onPress={() => setThemeMenuOpen(true)}
            hitSlop={10}
            style={({ pressed }) => [{
              width: 38, height: 38, borderRadius: 19,
              alignItems: "center", justifyContent: "center",
              backgroundColor: pressed ? "rgba(255,255,255,0.18)" : "transparent",
            }]}
          >
            <Feather name="more-vertical" size={22} color={SEA.white} />
          </Pressable>
        </View>
      </LinearGradient>

      {Object.keys(pins).length > 0 && (() => {
        const sorted = Object.entries(pins).sort((a, b) => (b[1].pinnedAt || "").localeCompare(a[1].pinnedAt || ""));
        const [pinId, pinData] = sorted[0];
        return (
          <Pressable
            onPress={() => scrollToMessage(pinId)}
            style={[styles.pinBanner, { backgroundColor: themeColors.surface, borderBottomColor: themeColors.border }]}
          >
            <Feather name="bookmark" size={16} color={themeColors.accent} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={{ fontSize: 11, fontFamily: "Inter_500Medium", color: themeColors.accent }}>
                Pinned message{sorted.length > 1 ? ` (${sorted.length})` : ""}
              </Text>
              <Text numberOfLines={1} style={{ fontSize: 13, fontFamily: "Inter_400Regular", color: themeColors.text }}>
                {pinData.snippet}
              </Text>
            </View>
            <Pressable onPress={() => unpinMessage(pinId)} hitSlop={8} style={{ padding: 4 }}>
              <Feather name="x" size={16} color={themeColors.textMuted} />
            </Pressable>
          </Pressable>
        );
      })()}

      {/* ─── Theme popup (Dark/Light toggle + Small/Medium/Large font selector) ─── */}
      <Modal
        visible={themeMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setThemeMenuOpen(false)}
      >
        <Pressable
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }}
          onPress={() => setThemeMenuOpen(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={{
              position: "absolute",
              top: insets.top + 60,
              right: 12,
              width: 260,
              backgroundColor: themeColors.surface,
              borderRadius: 14,
              paddingVertical: 14,
              paddingHorizontal: 16,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 8 },
              shadowOpacity: 0.25,
              shadowRadius: 16,
              elevation: 12,
              borderWidth: 1,
              borderColor: themeColors.border,
            }}
          >
            <Text style={{
              fontFamily: "Inter_700Bold", fontSize: 12, letterSpacing: 1.1,
              color: themeColors.textMuted, textTransform: "uppercase", marginBottom: 10,
            }}>
              Appearance
            </Text>

            {/* Dark / Light toggle row */}
            <Pressable
              onPress={() => { toggleMode(); Haptics.selectionAsync(); }}
              style={({ pressed }) => [{
                flexDirection: "row", alignItems: "center",
                paddingVertical: 10, paddingHorizontal: 4, borderRadius: 8,
                backgroundColor: pressed ? themeColors.surfaceAlt : "transparent",
              }]}
            >
              <Feather
                name={themeMode === "dark" ? "moon" : "sun"}
                size={18}
                color={themeColors.accent}
              />
              <Text style={{
                marginLeft: 12, flex: 1,
                fontFamily: "Inter_600SemiBold", fontSize: 14,
                color: themeColors.text,
              }}>
                {themeMode === "dark" ? "Dark Mode" : "Light Mode"}
              </Text>
              <View style={{
                width: 42, height: 24, borderRadius: 12,
                backgroundColor: themeMode === "dark" ? themeColors.accent : "#CBD5E1",
                justifyContent: "center",
                paddingHorizontal: 2,
              }}>
                <View style={{
                  width: 20, height: 20, borderRadius: 10,
                  backgroundColor: "#fff",
                  transform: [{ translateX: themeMode === "dark" ? 18 : 0 }],
                }} />
              </View>
            </Pressable>

            <View style={{ height: 1, backgroundColor: themeColors.border, marginVertical: 10 }} />

            <Text style={{
              fontFamily: "Inter_700Bold", fontSize: 12, letterSpacing: 1.1,
              color: themeColors.textMuted, textTransform: "uppercase", marginBottom: 8,
            }}>
              Font Size
            </Text>

            {/* Segmented XS / S / Regular / M / L / XL — 6 accessibility presets. */}
            <View style={{
              flexDirection: "row",
              backgroundColor: themeColors.surfaceAlt,
              borderRadius: 10,
              padding: 3,
              gap: 2,
              flexWrap: "nowrap",
            }}>
              {(["xs", "small", "regular", "medium", "large", "xl"] as FontSize[]).map((size) => {
                const active = fontSize === size;
                const label =
                  size === "xs" ? "XS" :
                  size === "small" ? "S" :
                  size === "regular" ? "R" :
                  size === "medium" ? "M" :
                  size === "large" ? "L" : "XL";
                const fontSz =
                  size === "xs" ? 10 :
                  size === "small" ? 11 :
                  size === "regular" ? 13 :
                  size === "medium" ? 15 :
                  size === "large" ? 17 : 19;
                return (
                  <Pressable
                    key={size}
                    onPress={() => { setFontSize(size); Haptics.selectionAsync(); }}
                    style={{
                      flex: 1, paddingVertical: 8, paddingHorizontal: 2,
                      borderRadius: 7,
                      backgroundColor: active ? themeColors.accent : "transparent",
                      alignItems: "center",
                    }}
                  >
                    <Text style={{
                      fontFamily: "Inter_700Bold",
                      fontSize: fontSz,
                      color: active ? (themeMode === "dark" ? "#0B2E29" : "#fff") : themeColors.text,
                    }}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={{
              marginTop: 6, fontFamily: "Inter_500Medium", fontSize: 10,
              color: themeColors.textMuted, textAlign: "center",
            }}>
              XS · Small · Regular · Medium · Large · XL
            </Text>
            <Text style={{
              marginTop: 10,
              fontFamily: "Inter_400Regular", fontSize: 11,
              color: themeColors.textMuted, textAlign: "center",
            }}>
              Current scale: {Math.round(scale(100))}%
            </Text>
          </Pressable>
        </Pressable>
      </Modal>

      <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={0}>
        <FlatList
          ref={flatListRef}
          data={listItems}
          keyExtractor={(item) => item.kind === "msg" ? item.msg.id.toString() : item.key}
          renderItem={renderChatItem}
          contentContainerStyle={styles.messageList}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          maxToRenderPerBatch={10}
          windowSize={10}
          initialNumToRender={20}
          removeClippedSubviews={Platform.OS !== "web"}
          // Track whether the user is at the bottom so we know whether to
          // auto-scroll on new messages, and to drive the FAB visibility.
          // Threshold of 200 px ≈ "user has scrolled past one or two bubbles
          // worth of content" — anything tighter feels jittery.
          onScroll={(e) => {
            const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
            const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
            const nearBottom = distanceFromBottom < 200;
            isAtBottomRef.current = nearBottom;
            setShowScrollFab(distanceFromBottom > 400);
          }}
          scrollEventThrottle={64}
          // When the list's content size changes (new message arrives) and
          // the user is pinned to the bottom, stay pinned. FlatList does
          // this automatically only with `inverted`; without it, we drive
          // the scroll ourselves via the effect above.
          onContentSizeChange={() => {
            if (isAtBottomRef.current) scrollToBottom(false);
          }}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <Feather name="message-circle" size={40} color={SEA.textLight} />
              <Text style={styles.emptyChatText}>No messages yet</Text>
              <Text style={styles.emptyChatSub}>Say hello!</Text>
            </View>
          }
        />

        {/* Floating "scroll to bottom" FAB — appears only when the user has
            scrolled up to read older messages. Tapping smoothly jumps back to
            the newest message. Styled in academy navy with a subtle shadow
            and ring to lift it off the chat background. */}
        {showScrollFab && (
          <Pressable
            onPress={() => {
              // Treat the tap as the user explicitly re-pinning to the
              // bottom — flip the ref immediately so any message arriving
              // mid-scroll continues to auto-follow instead of being missed.
              isAtBottomRef.current = true;
              setShowScrollFab(false);
              scrollToBottom(true);
            }}
            style={({ pressed }) => ([
              styles.scrollFab,
              // Each new upload card is ~70 px body + 8 px top margin = ~78 px.
              // Bump the FAB above the entire stack so it never overlaps an
              // in-flight upload card or its cancel button.
              { bottom: 14 + (activeUploads.length * 78) + (multiUpload ? 64 : 0) },
              pressed && { opacity: 0.82, transform: [{ scale: 0.96 }] },
            ])}
            hitSlop={6}
            accessibilityLabel="Scroll to latest message"
          >
            <Feather name="chevron-down" size={24} color={SEA.white} />
          </Pressable>
        )}

        {/* One banner per active background upload for this chat. Multiple
            uploads can run at once (e.g. user picks a video, then immediately
            sends a PDF) and each gets its own progress + cancel button. The
            uploads keep running in the background even if the user navigates
            away from this screen. */}
        {activeUploads.map((u) => {
          const isError = u.status === "error";
          const isDone = u.status === "done";
          const typeMeta: { icon: React.ComponentProps<typeof Feather>["name"]; label: string } =
            u.fileType === "image" ? { icon: "image", label: "Photo" } :
            u.fileType === "video" ? { icon: "video", label: "Video" } :
            u.fileType === "pdf" ? { icon: "file-text", label: "Document" } :
            { icon: "mic", label: "Voice note" };
          const sizeLabel = formatFileSize(u.fileSize ?? null);
          const subtitle = isError
            ? (u.error ? u.error.slice(0, 80) : "Failed to send")
            : isDone
            ? "Sent"
            : sizeLabel
            ? `${typeMeta.label} · ${sizeLabel} · ${u.percent}%`
            : `${typeMeta.label} · ${u.percent}%`;
          return (
            <View
              key={u.id}
              style={[
                styles.uploadCard,
                isError && { backgroundColor: "#FEF2F2", borderColor: "rgba(220,38,38,0.30)" },
                isDone && { backgroundColor: "#ECFDF5", borderColor: "rgba(16,185,129,0.30)" },
              ]}
            >
              <View style={[
                styles.uploadIconWrap,
                isError && { backgroundColor: "rgba(220,38,38,0.12)" },
                isDone && { backgroundColor: "rgba(16,185,129,0.15)" },
              ]}>
                <Feather
                  name={isError ? "alert-circle" : isDone ? "check" : typeMeta.icon}
                  size={20}
                  color={isError ? "#dc2626" : isDone ? "#059669" : SEA.navyMid}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text
                    style={[styles.uploadCardTitle, isError && { color: "#991B1B" }, isDone && { color: "#065F46" }]}
                    numberOfLines={1}
                    ellipsizeMode="middle"
                  >
                    {u.fileName}
                  </Text>
                  {!isError && !isDone && (
                    <Text style={styles.uploadCardPercent}>
                      {u.percent}%
                    </Text>
                  )}
                </View>
                <Text
                  style={[styles.uploadCardSub, isError && { color: "#dc2626" }, isDone && { color: "#059669" }]}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
                {!isError && !isDone && (
                  <View style={styles.progressBar}>
                    <View style={[styles.progressFill, { width: `${Math.max(2, u.percent)}%` }]} />
                  </View>
                )}
              </View>
              {!isError && !isDone && (
                <Pressable
                  onPress={() => cancelUpload(u.id)}
                  style={({ pressed }) => ([styles.uploadCancelBtn, pressed && { opacity: 0.6 }])}
                  hitSlop={10}
                  accessibilityLabel="Cancel upload"
                >
                  <Feather name="x" size={18} color="#dc2626" />
                </Pressable>
              )}
            </View>
          );
        })}

        {/* Legacy banner kept for voice notes which still go through the old
            inline path (they're small and finish in <1s, so the in-screen
            indicator is enough — no need for background-survival). */}
        {sendingType === "voice" && activeUploads.length === 0 && (
          <View style={[styles.sendingBanner, { borderTopWidth: 2, borderTopColor: SEA.navyMid, paddingVertical: 10 }]}>
            <ActivityIndicator size="small" color={SEA.navyMid} />
            <Text style={[styles.sendingBannerText, { flex: 1, marginLeft: 8 }]}>Sending voice note</Text>
          </View>
        )}

        {/* Multi-image batch upload banner — shows aggregate progress across
            all images in the batch and lets the user cancel the whole batch. */}
        {multiUpload && (
          <View style={styles.sendingBanner}>
            <View style={{
              width: 32, height: 32, borderRadius: 16,
              backgroundColor: "rgba(10,31,77,0.08)",
              alignItems: "center", justifyContent: "center",
            }}>
              <ActivityIndicator size="small" color={SEA.navyMid} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <Text style={styles.sendingBannerText} numberOfLines={1}>
                  Sending {multiUpload.total} {multiUpload.total === 1 ? "image" : "images"}
                </Text>
                <Text style={{
                  fontFamily: "Inter_700Bold", fontSize: 13, color: SEA.navyMid,
                  marginLeft: 8, minWidth: 36, textAlign: "right",
                }}>
                  {multiUpload.percent}%
                </Text>
              </View>
              <View style={styles.progressBar}>
                <View style={[styles.progressFill, { width: `${multiUpload.percent}%` }]} />
              </View>
            </View>
            <Pressable
              onPress={() => { multiUploadAbortRef.current?.abort(); }}
              style={({ pressed }) => ([{
                width: 32, height: 32, borderRadius: 16,
                backgroundColor: "rgba(220,38,38,0.10)",
                alignItems: "center", justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
              }])}
              hitSlop={8}
            >
              <Feather name="x" size={16} color="#dc2626" />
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
          <Pressable onPress={() => setScanMenuOpen(true)} style={styles.actionBtn} hitSlop={8} disabled={!!editingMsg}>
            <Feather name="paperclip" size={22} color={SEA.navyLight} />
          </Pressable>
          <View style={styles.textInputWrap}>
            <TextInput
              ref={inputRef}
              style={styles.textInput}
              placeholder="Message..."
              placeholderTextColor={SEA.textLight}
              value={text}
              onChangeText={handleTyping}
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
            {actionMsg && (
              <View style={styles.emojiRow}>
                {["👍", "❤️", "😂", "😮", "😢", "🙏"].map((emo) => (
                  <Pressable
                    key={emo}
                    onPress={() => { const m = actionMsg; setActionMsg(null); setTimeout(() => toggleReaction(m, emo), 50); }}
                    style={styles.emojiBtn}
                    hitSlop={6}
                  >
                    <Text style={{ fontSize: 26 }}>{emo}</Text>
                  </Pressable>
                ))}
              </View>
            )}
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
                icon: "bookmark",
                label: pins[String(m.id)] ? "Unpin" : "Pin",
                onPress: () => (pins[String(m.id)] ? unpinMessage(String(m.id)) : pinMessage(m)),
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

      {/* Attachment menu: document, scan pages, photos → PDF */}
      <Modal
        visible={scanMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setScanMenuOpen(false)}
      >
        <Pressable style={styles.attachOverlay} onPress={() => setScanMenuOpen(false)}>
          <Pressable style={[styles.attachSheet, { paddingBottom: Math.max(insets.bottom, 16) }]} onPress={(e) => e.stopPropagation()}>
            <View style={styles.attachHandle} />
            <Pressable
              style={styles.attachItem}
              onPress={() => { setScanMenuOpen(false); void pickDocument(); }}
            >
              <View style={[styles.attachIcon, { backgroundColor: "#EEF2FF" }]}>
                <Feather name="file" size={20} color="#4F46E5" />
              </View>
              <View style={styles.attachText}>
                <Text style={styles.attachTitle}>Document</Text>
                <Text style={styles.attachSub}>Send a PDF or file</Text>
              </View>
            </Pressable>
            <Pressable style={styles.attachItem} onPress={() => void scanDocument()}>
              <View style={[styles.attachIcon, { backgroundColor: "#E7F8EE" }]}>
                <Feather name="camera" size={20} color={SEA.navy} />
              </View>
              <View style={styles.attachText}>
                <Text style={styles.attachTitle}>Scan pages</Text>
                <Text style={styles.attachSub}>Capture multiple pages, send as photos or PDF</Text>
              </View>
            </Pressable>
            <Pressable style={styles.attachItem} onPress={() => void imagesToPdf()}>
              <View style={[styles.attachIcon, { backgroundColor: "#FEF2F2" }]}>
                <Feather name="file-text" size={20} color="#DC2626" />
              </View>
              <View style={styles.attachText}>
                <Text style={styles.attachTitle}>Photos → PDF</Text>
                <Text style={styles.attachSub}>Turn gallery photos into one PDF</Text>
              </View>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Blocking overlay while a PDF is being generated */}
      {preparingPdf && (
        <View style={styles.pdfOverlay} pointerEvents="auto">
          <View style={styles.pdfCard}>
            <ActivityIndicator size="large" color={SEA.navy} />
            <Text style={styles.pdfText}>Creating PDF…</Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#E7F3EF" },
  reactionRow: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: -4, marginBottom: 2, paddingHorizontal: 4, maxWidth: "80%" },
  reactionPill: { flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 7, paddingVertical: 2, borderWidth: 1, borderColor: "#E2E8F0", shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  reactionPillMine: { borderColor: SEA.accent, backgroundColor: "#E7F8EE" },
  reactionCount: { marginLeft: 3, fontSize: 11, fontFamily: "Inter_500Medium", color: SEA.textSecondary },
  pinBanner: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1 },
  emojiRow: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F1F5F9", marginBottom: 4 },
  emojiBtn: { padding: 4 },
  flex: { flex: 1 },
  attachOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)", justifyContent: "flex-end" },
  attachSheet: { backgroundColor: SEA.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 8, paddingHorizontal: 12 },
  attachHandle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: "#CBD5E1", marginBottom: 8 },
  attachItem: { flexDirection: "row", alignItems: "center", paddingVertical: 12, paddingHorizontal: 6 },
  attachIcon: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", marginRight: 14 },
  attachText: { flex: 1 },
  attachTitle: { fontFamily: "Inter_600SemiBold", fontSize: 15, color: SEA.textPrimary },
  attachSub: { fontFamily: "Inter_400Regular", fontSize: 12, color: SEA.textSecondary, marginTop: 1 },
  pdfOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  pdfCard: { backgroundColor: SEA.white, borderRadius: 16, paddingVertical: 24, paddingHorizontal: 32, alignItems: "center", gap: 12 },
  pdfText: { fontFamily: "Inter_500Medium", fontSize: 14, color: SEA.textPrimary },
  header: { paddingHorizontal: 14, paddingBottom: 12, elevation: 4, shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.15, shadowRadius: 4 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  backBtn: {
    width: 34, height: 34, borderRadius: 17,
    alignItems: "center", justifyContent: "center",
  },
  headerAvatar: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.22)", alignItems: "center", justifyContent: "center",
    borderWidth: 1.5, borderColor: "rgba(255,255,255,0.3)",
  },
  headerAvatarText: { fontFamily: "Inter_700Bold", fontSize: 14, color: SEA.white },
  headerInfo: { flex: 1, marginLeft: 4 },
  headerAppName: { fontFamily: "Inter_400Regular", fontSize: 10, color: "rgba(255,255,255,0.65)", letterSpacing: 0.5, textTransform: "uppercase", marginBottom: 1 },
  headerName: { fontFamily: "Inter_600SemiBold", fontSize: 16, color: SEA.white, letterSpacing: 0.2 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 1 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  headerStatus: { fontFamily: "Inter_400Regular", fontSize: 12, color: "rgba(255,255,255,0.75)" },
  messageList: { paddingHorizontal: 8, paddingTop: 10, paddingBottom: 6, flexGrow: 1, justifyContent: "flex-end" },
  scrollFab: {
    position: "absolute",
    right: 14,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: SEA.navyMid,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 8,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.18)",
  },
  sendingBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#F4F6FB",
    borderTopWidth: 1,
    borderTopColor: "rgba(10, 31, 77, 0.08)",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  uploadCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "rgba(10, 31, 77, 0.12)",
    borderRadius: 14,
    marginHorizontal: 10,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    shadowColor: "#0B2E29",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.10,
    shadowRadius: 6,
    elevation: 3,
  },
  uploadIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(10,31,77,0.08)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  uploadCardTitle: {
    fontFamily: "Inter_700Bold",
    fontSize: 13.5,
    color: "#0B2E29",
    letterSpacing: 0.1,
    flex: 1,
    marginRight: 8,
  },
  uploadCardPercent: {
    fontFamily: "Inter_700Bold",
    fontSize: 13,
    color: "#12A480",
    minWidth: 38,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  uploadCardSub: {
    fontFamily: "Inter_500Medium",
    fontSize: 11.5,
    color: "#475569",
    marginTop: 2,
    letterSpacing: 0.2,
  },
  uploadCancelBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(220,38,38,0.10)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  sendingBannerText: {
    fontFamily: "Inter_600SemiBold",
    fontSize: 13,
    color: SEA.navyMid,
    letterSpacing: 0.1,
  },
  progressBar: {
    height: 6,
    backgroundColor: "rgba(10, 31, 77, 0.10)",
    borderRadius: 3,
    marginTop: 4,
    overflow: "hidden",
  },
  progressFill: {
    height: 6,
    backgroundColor: SEA.navyMid,
    borderRadius: 3,
  },
  dateSep: { flexDirection: "row", alignItems: "center", justifyContent: "center", marginVertical: 12, paddingHorizontal: 8 },
  dateSepLine: { width: 0, height: 0 },
  dateSepText: { fontFamily: "Inter_500Medium", fontSize: 11, color: "#54656f", backgroundColor: "rgba(225,245,254,0.92)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, overflow: "hidden", textAlign: "center" },
  emptyChat: { flex: 1, alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 60 },
  emptyChatText: { fontFamily: "Inter_600SemiBold", fontSize: 17, color: SEA.textPrimary },
  emptyChatSub: { fontFamily: "Inter_400Regular", fontSize: 14, color: SEA.textSecondary },
  bubbleRow: { flexDirection: "row", marginVertical: 2, alignItems: "flex-end", paddingHorizontal: 2 },
  bubbleRowMine: { justifyContent: "flex-end" },
  bubble: {
    maxWidth: "78%", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7,
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.13, shadowRadius: 1.5, elevation: 1,
  },
  bubbleMedia: { paddingHorizontal: 4, paddingVertical: 4 },
  pdfBubble: { paddingVertical: 10, minWidth: 220 },
  bubbleMine: { backgroundColor: "#D9FDD3", borderTopRightRadius: 4 },
  bubbleTheirs: { backgroundColor: SEA.white, borderTopLeftRadius: 4 },
  bubbleText: { fontFamily: "Inter_400Regular", fontSize: 15, lineHeight: 21 },
  // Solid near-black for crisp contrast on the light-green/white bubble bgs.
  // In dark mode these are overridden inline from themeColors.bubbleMineText/TheirsText.
  bubbleTextMine: { color: "#000000" },
  bubbleTextTheirs: { color: "#000000" },
  timeTick: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", marginTop: 2, gap: 3 },
  bubbleTime: { fontFamily: "Inter_400Regular", fontSize: 10.5 },
  bubbleTimeMine: { color: "#3D4A57" },
  bubbleTimeTheirs: { color: "#3D4A57" },
  msgImage: { width: 230, height: 230, borderRadius: 8 },
  videoThumb: {
    width: 230, height: 160, borderRadius: 8,
    backgroundColor: "#0b141a", alignItems: "center", justifyContent: "center",
    marginBottom: 6, overflow: "hidden",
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
    paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4,
    backgroundColor: "transparent", gap: 6,
  },
  actionBtn: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: "transparent",
    alignItems: "center", justifyContent: "center", marginBottom: 4,
  },
  textInputWrap: {
    flex: 1, backgroundColor: "#FFFFFF", borderRadius: 24,
    paddingHorizontal: 16, paddingVertical: Platform.OS === "ios" ? 10 : 6,
    maxHeight: 120, justifyContent: "center",
    shadowColor: "#000", shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 1, elevation: 1,
  },
  textInput: { fontFamily: "Inter_400Regular", fontSize: 15.5, color: "#111B21", maxHeight: 100, padding: 0 },
  sendBtn: {
    width: 46, height: 46, borderRadius: 23, backgroundColor: "#1e40af",
    alignItems: "center", justifyContent: "center", marginBottom: 1,
    shadowColor: "#000", shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.2, shadowRadius: 3, elevation: 3,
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
