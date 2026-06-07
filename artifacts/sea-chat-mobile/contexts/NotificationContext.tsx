import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Alert, AppState, AppStateStatus, Platform, View } from "react-native";
import { io, type Socket } from "socket.io-client";

import { InAppBanner, type BannerMessage } from "@/components/InAppBanner";
import { useAuth } from "@/contexts/AuthContext";
import { savePushTokenToRTDB } from "@/lib/pushNotify";

// Module-level mirror of the chat the user is currently viewing. The
// foreground notification handler below is created once at import time and
// cannot read React state, so we keep this in a module variable that the
// provider updates. When a push arrives for the chat the user is already
// looking at, we suppress the heads-up so they aren't notified about a
// message that's already on their screen.
let moduleActiveChatId: string | null = null;

// expo-notifications no longer works inside Expo Go — skip all push/system
// notification calls when running there. In-app banners via socket still work.
const IS_EXPO_GO = Constants.appOwnership === "expo";

if (!IS_EXPO_GO) {
  // Foreground notification handler. We need TWO different behaviours:
  //
  //  • Message notifications  → loud heads-up banner + sound + badge
  //  • Upload-progress         → completely silent, no banner, no sound,
  //    no list entry beyond the persistent ongoing notification itself.
  //
  // The uploadManager tags its notifications with data.kind === "upload-progress"
  // (and "upload-complete"/"upload-error" for terminal states). We branch on
  // that tag here so progress updates never trigger the loud alert pipeline
  // — that was causing the "buzzing every 1%" symptom and throttling
  // upload speed because every alert ran the foreground notification UI.
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const kind = (notification.request.content.data as { kind?: string } | undefined)?.kind;
      if (kind === "upload-progress") {
        // Silent — the notification is already visible in the shade as a
        // sticky ongoing entry; we just don't want to re-alert on each tick.
        return {
          shouldShowAlert: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
          shouldShowBanner: false,
          shouldShowList: false,
        };
      }
      // Suppress the heads-up when the user is already viewing the chat the
      // message belongs to — the message is already on their screen.
      const senderId = (notification.request.content.data as { userId?: string | number } | undefined)?.userId;
      if (senderId != null && moduleActiveChatId != null && String(senderId) === moduleActiveChatId) {
        return {
          shouldShowAlert: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
          shouldShowBanner: false,
          shouldShowList: false,
        };
      }
      // Default (incoming chat messages, etc.) — loud heads-up.
      return {
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      };
    },
  });
}

interface NotificationContextValue {
  unreadCounts: Record<string, number>;
  clearUnread: (userId: string) => void;
  activeChatId: string | null;
  setActiveChatId: (id: string | null) => void;
}

const NotificationContext = createContext<NotificationContextValue>({
  unreadCounts: {},
  clearUnread: () => {},
  activeChatId: null,
  setActiveChatId: () => {},
});

const UNREAD_STORAGE_KEY = "sea_unread_counts";

async function registerPushToken(
  apiBase: string,
  token: string,
  userId: number,
  authToken: string
): Promise<void> {
  try {
    const res = await fetch(`${apiBase}/users/push-token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ userId, pushToken: token }),
    });
    if (!res.ok) {
      console.warn("[Push] Token registration returned non-OK status:", res.status);
    } else {
      console.log("[Push] Token registered successfully");
    }
  } catch (err) {
    console.warn("[Push] Token registration failed:", err);
  }
}

async function getAndRegisterToken(
  apiBase: string,
  userId: number,
  authToken: string
): Promise<void> {
  if (!Device.isDevice) {
    console.warn("[Push] Running on simulator — push notifications are not supported.");
    return;
  }
  // CRITICAL: read projectId dynamically from app.json so it can never drift
  // from the actual EAS project. A wrong projectId here causes
  // getExpoPushTokenAsync to either throw or return a token for a
  // non-existent project — exp.host then silently fails to deliver via FCM.
  const projectId =
    (Constants?.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ??
    (Constants?.easConfig as { projectId?: string } | undefined)?.projectId;

  if (!projectId) {
    console.error("[Push] FATAL: no EAS projectId found in app config — cannot register for push.");
    return;
  }

  try {
    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const expoPushToken = tokenData.data;
    console.log("[Push] Got Expo token:", expoPushToken, "(projectId:", projectId, ")");
    if (expoPushToken) {
      // Store the token in RTDB so other mobile users can deliver pushes to
      // this device directly (the API server can't — mobile users aren't in
      // its Postgres user table). Also keep the legacy server registration.
      await savePushTokenToRTDB(String(userId), expoPushToken);
      await registerPushToken(apiBase, expoPushToken, userId, authToken);
    } else {
      console.error("[Push] getExpoPushTokenAsync returned an empty token.");
    }
  } catch (err) {
    console.error("[Push] Failed to get/register Expo push token:", err);
  }
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { user, token, apiBase } = useAuth();
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<BannerMessage | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const activeChatIdRef = useRef<string | null>(null);
  const notificationListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);
  const permissionsGrantedRef = useRef(false);

  activeChatIdRef.current = activeChatId;
  moduleActiveChatId = activeChatId;

  // Load persisted unread counts on mount
  useEffect(() => {
    AsyncStorage.getItem(UNREAD_STORAGE_KEY).then((stored) => {
      if (stored) {
        try {
          setUnreadCounts(JSON.parse(stored));
        } catch {}
      }
    });
  }, []);

  // Persist unread counts whenever they change
  useEffect(() => {
    AsyncStorage.setItem(UNREAD_STORAGE_KEY, JSON.stringify(unreadCounts));
  }, [unreadCounts]);

  // Request permissions, create Android channel, and register Expo push token.
  // Skipped entirely in Expo Go — expo-notifications is not supported there.
  useEffect(() => {
    if (IS_EXPO_GO || !user || !token) return;

    (async () => {
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("messages", {
          name: "Messages",
          importance: Notifications.AndroidImportance.MAX,
          vibrationPattern: [0, 250, 250, 250],
          lightColor: "#1A237E",
          sound: "default",
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });
      }

      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;

      if (existingStatus !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync({
          ios: {
            allowAlert: true,
            allowBadge: true,
            allowSound: true,
            allowCriticalAlerts: false,
          },
        });
        finalStatus = status;
      }

      if (finalStatus !== "granted") {
        Alert.alert(
          "Notifications Disabled",
          "You won't receive message notifications while the app is closed. To enable them, go to your device Settings and allow notifications for SEA CHAT.",
          [{ text: "OK", style: "default" }]
        );
        permissionsGrantedRef.current = false;
        return;
      }

      permissionsGrantedRef.current = true;
      await getAndRegisterToken(apiBase, user.id, token);
    })();
  }, [user, token, apiBase]);

  // Re-register push token and rejoin socket room whenever the app returns to foreground.
  useEffect(() => {
    if (IS_EXPO_GO || !user || !token) return;

    const sub = AppState.addEventListener("change", async (next: AppStateStatus) => {
      const prev = appStateRef.current;
      appStateRef.current = next;

      if (next === "active" && prev !== "active") {
        if (permissionsGrantedRef.current) {
          await getAndRegisterToken(apiBase, user.id, token);
        }

        const socket = socketRef.current;
        // Re-join the user's personal room. The API server emits new-message
        // events into room `user:${receiverId}`, so the room name MUST be
        // prefixed with `user:` — joining just the bare id silently drops
        // every incoming notification.
        if (socket?.connected) {
          socket.emit("join", `user:${user.id}`);
        } else if (socket && !socket.connected) {
          socket.connect();
        }
      }
    });

    return () => sub.remove();
  }, [user, token, apiBase]);

  // AppState tracking for in-app banner logic (always runs, even in Expo Go)
  useEffect(() => {
    if (!IS_EXPO_GO) return;
    const sub = AppState.addEventListener("change", (next: AppStateStatus) => {
      appStateRef.current = next;
    });
    return () => sub.remove();
  }, []);

  // Handle tapping a system notification — navigate to the correct chat.
  // Skipped in Expo Go.
  useEffect(() => {
    if (IS_EXPO_GO) return;

    // Clear badge when app is opened
    Notifications.setBadgeCountAsync(0).catch(() => {});

    notificationListener.current = Notifications.addNotificationReceivedListener((notification) => {
      console.log("[Push] Notification received in foreground:", notification.request.identifier);
    });

    responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as {
        userId?: string;
        userName?: string;
      };
      console.log("[Push] Notification tapped, navigating to chat:", data?.userId);
      if (data?.userId) {
        Notifications.setBadgeCountAsync(0).catch(() => {});
        router.push({
          pathname: "/chat/[userId]",
          params: { userId: data.userId, userName: data.userName ?? "" },
        });
      }
    });

    return () => {
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, []);

  // Global socket — manages foreground unread counts + in-app banner.
  // Works in both Expo Go and production builds.
  useEffect(() => {
    if (!user || !token) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      return;
    }

    const serverUrl = `https://${process.env.EXPO_PUBLIC_DOMAIN}`;
    const socket = io(serverUrl, {
      path: "/api/socket.io",
      transports: ["websocket"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 20,
    });
    socketRef.current = socket;

    // The API server emits new-message events to `io.to('user:${receiverId}')`
    // — see artifacts/api-server/src/routes/messages.ts. The room name MUST
    // include the `user:` prefix or none of the foreground in-app banners
    // (or any other server-pushed events targeting this user) will fire.
    socket.on("connect", () => {
      socket.emit("join", `user:${user.id}`);
    });

    socket.on("reconnect", () => {
      socket.emit("join", `user:${user.id}`);
    });

    socket.on("new_message", async (msg: {
      id: number;
      sender: string;
      receiver: string;
      message: string;
      type: string;
      fileName?: string;
      timestamp: string;
      senderName?: string;
    }) => {
      const isForMe = String(msg.receiver) === String(user.id);
      if (!isForMe) return;

      const senderId = String(msg.sender);
      const isCurrentlyViewing = activeChatIdRef.current === senderId;

      if (!isCurrentlyViewing) {
        setUnreadCounts((prev) => ({
          ...prev,
          [senderId]: (prev[senderId] ?? 0) + 1,
        }));

        // Only show in-app banner when app is in the foreground.
        // Background/killed state is handled by FCM/APNs push notifications.
        if (appStateRef.current === "active") {
          let body = "";
          if (msg.type === "text")
            body = msg.message.length > 100 ? msg.message.slice(0, 100) + "…" : msg.message;
          else if (msg.type === "image") body = "📷 Sent a photo";
          else if (msg.type === "pdf") body = `📄 ${msg.fileName || "Sent a document"}`;
          else if (msg.type === "voice") body = "🎤 Sent a voice note";
          else body = "Sent you a message";

          setBannerMsg({
            title: msg.senderName || "New Message",
            body,
            userId: senderId,
            userName: msg.senderName ?? "",
          });
        }
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user, token]);

  const clearUnread = useCallback((userId: string) => {
    setUnreadCounts((prev) => {
      if (!prev[userId]) return prev;
      const next = { ...prev };
      delete next[userId];
      return next;
    });
  }, []);

  const handleBannerPress = useCallback((userId: string, userName: string) => {
    clearUnread(userId);
    router.push({
      pathname: "/chat/[userId]",
      params: { userId, userName },
    });
  }, [clearUnread]);

  return (
    <NotificationContext.Provider value={{ unreadCounts, clearUnread, activeChatId, setActiveChatId }}>
      <View style={{ flex: 1 }}>
        {children}
        <InAppBanner
          banner={bannerMsg}
          onPress={handleBannerPress}
          onDismiss={() => setBannerMsg(null)}
        />
      </View>
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  return useContext(NotificationContext);
}
