import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type ThemeMode = "light" | "dark";
// 6-step accessibility presets. Old persisted values ("small"/"medium"/"large")
// are still accepted on hydration and map to the equivalent new key.
export type FontSize = "xs" | "small" | "regular" | "medium" | "large" | "xl";

const FONT_SCALE: Record<FontSize, number> = {
  xs: 0.78,
  small: 0.88,
  regular: 1.0,
  medium: 1.1,
  large: 1.22,
  xl: 1.4,
};

const ALL_FONT_SIZES: FontSize[] = ["xs", "small", "regular", "medium", "large", "xl"];

interface ThemePalette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  bubbleMine: string;
  bubbleMineText: string;
  bubbleTheirs: string;
  bubbleTheirsText: string;
  inputBg: string;
  headerStart: string;
  headerEnd: string;
  accent: string;
}

const LIGHT: ThemePalette = {
  bg: "#F4F1E8",
  surface: "#FFFFFF",
  surfaceAlt: "#FFF8EC",
  border: "#E0D9C4",
  text: "#0A1F4D",
  textSecondary: "#6B7280",
  textMuted: "#9CA3AF",
  bubbleMine: "#0A1F4D",
  bubbleMineText: "#FFFFFF",
  bubbleTheirs: "#FFFFFF",
  bubbleTheirsText: "#0A1F4D",
  inputBg: "#FFFFFF",
  headerStart: "#0A1F4D",
  headerEnd: "#142D6A",
  accent: "#F39C1F",
};

const DARK: ThemePalette = {
  bg: "#0B1220",
  surface: "#1A2540",
  surfaceAlt: "#1E2A47",
  border: "#2A3A5F",
  text: "#F1F5F9",
  textSecondary: "#94A3B8",
  textMuted: "#64748B",
  bubbleMine: "#1E40AF",
  bubbleMineText: "#FFFFFF",
  bubbleTheirs: "#1E293B",
  bubbleTheirsText: "#F1F5F9",
  inputBg: "#1E293B",
  headerStart: "#0B1E3D",
  headerEnd: "#1E3A8A",
  accent: "#FFB347",
};

interface ThemeContextValue {
  mode: ThemeMode;
  fontSize: FontSize;
  fontScale: number;
  colors: ThemePalette;
  toggleMode: () => void;
  setMode: (m: ThemeMode) => void;
  setFontSize: (s: FontSize) => void;
  scale: (size: number) => number;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const KEY_MODE = "sea_theme_mode";
const KEY_SIZE = "sea_font_size";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("light");
  const [fontSize, setFontSizeState] = useState<FontSize>("regular");

  useEffect(() => {
    (async () => {
      try {
        const m = await AsyncStorage.getItem(KEY_MODE);
        if (m === "dark" || m === "light") setModeState(m);
        const s = await AsyncStorage.getItem(KEY_SIZE);
        // Accept any of the 6 new sizes. Legacy "medium" (previously the 1.0
        // scale) is remapped to "regular" so existing users keep their default.
        if (s === "medium") setFontSizeState("regular");
        else if (s && (ALL_FONT_SIZES as string[]).includes(s)) setFontSizeState(s as FontSize);
      } catch {}
    })();
  }, []);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    AsyncStorage.setItem(KEY_MODE, m).catch(() => {});
  }, []);

  const toggleMode = useCallback(() => {
    setModeState((prev) => {
      const next = prev === "light" ? "dark" : "light";
      AsyncStorage.setItem(KEY_MODE, next).catch(() => {});
      return next;
    });
  }, []);

  const setFontSize = useCallback((s: FontSize) => {
    setFontSizeState(s);
    AsyncStorage.setItem(KEY_SIZE, s).catch(() => {});
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const colors = mode === "dark" ? DARK : LIGHT;
    const fontScale = FONT_SCALE[fontSize];
    return {
      mode,
      fontSize,
      fontScale,
      colors,
      toggleMode,
      setMode,
      setFontSize,
      scale: (size: number) => Math.round(size * fontScale),
    };
  }, [mode, fontSize, toggleMode, setMode, setFontSize]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be inside ThemeProvider");
  return ctx;
}
