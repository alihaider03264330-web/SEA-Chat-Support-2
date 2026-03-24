import { Feather } from "@expo/vector-icons";
import React, { useCallback, useEffect, useRef } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import SEA from "@/constants/colors";

export interface BannerMessage {
  title: string;
  body: string;
  userId: string;
  userName: string;
}

interface Props {
  banner: BannerMessage | null;
  onPress: (userId: string, userName: string) => void;
  onDismiss: () => void;
}

export function InAppBanner({ banner, onPress, onDismiss }: Props) {
  const insets = useSafeAreaInsets();
  const translateY = useRef(new Animated.Value(-140)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const autoHideRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isShowing = useRef(false);

  const hide = useCallback(() => {
    if (autoHideRef.current) clearTimeout(autoHideRef.current);
    Animated.parallel([
      Animated.timing(translateY, { toValue: -140, duration: 280, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 0, duration: 280, useNativeDriver: true }),
    ]).start(() => {
      isShowing.current = false;
      onDismiss();
    });
  }, [translateY, opacity, onDismiss]);

  useEffect(() => {
    if (banner) {
      if (autoHideRef.current) clearTimeout(autoHideRef.current);
      if (!isShowing.current) {
        isShowing.current = true;
        Animated.parallel([
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: true,
            tension: 70,
            friction: 11,
          }),
          Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: true }),
        ]).start();
      }
      autoHideRef.current = setTimeout(hide, 4500);
    } else {
      hide();
    }

    return () => {
      if (autoHideRef.current) clearTimeout(autoHideRef.current);
    };
  }, [banner]);

  if (!banner) return null;

  return (
    <Animated.View
      style={[
        styles.wrapper,
        {
          top: insets.top + 10,
          transform: [{ translateY }],
          opacity,
        },
      ]}
      pointerEvents="box-none"
    >
      <Pressable
        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        onPress={() => {
          hide();
          onPress(banner.userId, banner.userName);
        }}
      >
        <View style={styles.iconCircle}>
          <Feather name="message-circle" size={22} color={SEA.white} />
        </View>

        <View style={styles.textWrap}>
          <Text style={styles.title} numberOfLines={1}>
            {banner.title}
          </Text>
          <Text style={styles.body} numberOfLines={2}>
            {banner.body}
          </Text>
        </View>

        <Pressable onPress={hide} style={styles.closeBtn} hitSlop={10}>
          <Feather name="x" size={16} color="rgba(255,255,255,0.6)" />
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 12,
    right: 12,
    zIndex: 9999,
    elevation: 20,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: SEA.navy,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 12,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.1)",
  },
  cardPressed: {
    opacity: 0.88,
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "rgba(255,255,255,0.15)",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  textWrap: {
    flex: 1,
  },
  title: {
    fontFamily: "Inter_600SemiBold",
    fontSize: 14,
    color: SEA.white,
    marginBottom: 3,
  },
  body: {
    fontFamily: "Inter_400Regular",
    fontSize: 13,
    color: "rgba(255,255,255,0.82)",
    lineHeight: 18,
  },
  closeBtn: {
    padding: 4,
    flexShrink: 0,
  },
});
