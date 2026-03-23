import AsyncStorage from "@react-native-async-storage/async-storage";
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
import { AppState, AppStateStatus, Platform } from "react-native";
import { io, type Socket } from "socket.io-client";

import { useAuth } from "@/contexts/AuthContext";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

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

async function registerPushToken(apiBase: string, token: string, userId: number, authToken: string) {
  try {
    await fetch(`${apiBase}/users/push-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({ userId, pushToken: token }),
    });
  } catch {}
}

export function NotificationProvider({ children }: { children: React.ReactNode }) {
  const { user, token, apiBase } = useAuth();
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({});
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const activeChatIdRef = useRef<string | null>(null);
  const notificationListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);

  activeChatIdRef.current = activeChatId;

  // Load persisted unread counts on mount
  useEffect(() => {
    AsyncStorage.getItem(UNREAD_STORAGE_KEY).then((stored) => {
      if (stored) {
        try { setUnreadCounts(JSON.parse(stored)); } catch {}
      }
    });
  }, []);

  // Persist unread counts whenever they change
  useEffect(() => {
    AsyncStorage.setItem(UNREAD_STORAGE_KEY, JSON.stringify(unreadCounts));
  }, [unreadCounts]);

  // Track app state
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      appStateRef.current = next;
    });
    return () => sub.remove();
  }, []);

  // Request permissions, create channel, and register Expo push token
  useEffect(() => {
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
        });
      }

      const { status: existingStatus } = await Notifications.getPermissionsAsync();
      let finalStatus = existingStatus;
      if (existingStatus !== "granted") {
        const { status } = await Notifications.requestPermissionsAsync();
        finalStatus = status;
      }

      if (finalStatus !== "granted") return;

      // Get Expo push token and register with server
      try {
        const tokenData = await Notifications.getExpoPushTokenAsync({
          projectId: "c2d09d4f-61b3-4223-b64a-a4d464c36928",
        });
        const expoPushToken = tokenData.data;
        if (expoPushToken && user && token) {
          await registerPushToken(apiBase, expoPushToken, user.id, token);
        }
      } catch (err) {
        console.log("Push token registration failed:", err);
      }
    })();
  }, [user, token, apiBase]);

  // Handle tapping a notification — navigate to the chat
  useEffect(() => {
    notificationListener.current = Notifications.addNotificationReceivedListener(() => {});
    responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as {
        userId?: string;
        userName?: string;
      };
      if (data?.userId) {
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

  // Global socket — for foreground/background unread badge + local notification fallback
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

    socket.on("connect", () => {
      socket.emit("join", String(user.id));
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

        // Local notification (works when app is backgrounded but not killed)
        // Killed-app notifications are handled server-side via Expo Push API
        const appState = appStateRef.current;
        if (appState === "active") {
          // Only schedule a local notification when app is active and chat not open
          // (background/killed cases are handled by the server push notification)
          let body = "";
          if (msg.type === "text") body = msg.message.length > 80 ? msg.message.slice(0, 80) + "…" : msg.message;
          else if (msg.type === "image") body = "📷 Sent a photo";
          else if (msg.type === "pdf") body = `📄 ${msg.fileName || "Sent a document"}`;
          else if (msg.type === "voice") body = "🎤 Sent a voice note";

          const title = msg.senderName || "New Message";

          await Notifications.scheduleNotificationAsync({
            content: {
              title,
              body,
              data: { userId: senderId, userName: msg.senderName ?? "" },
              sound: "default",
              ...(Platform.OS === "android" && { channelId: "messages" }),
            },
            trigger: null,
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

  return (
    <NotificationContext.Provider value={{ unreadCounts, clearUnread, activeChatId, setActiveChatId }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  return useContext(NotificationContext);
}
