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
  bg: "#E7F3EF",
  surface: "#FFFFFF",
  surfaceAlt: "#F0F7F4",
  border: "#D5E6DF",
  text: "#0B2E29",
  textSecondary: "#5B7A72",
  textMuted: "#9CB3AC",
  bubbleMine: "#12A480",
  bubbleMineText: "#FFFFFF",
  bubbleTheirs: "#FFFFFF",
  bubbleTheirsText: "#0B2E29",
  inputBg: "#FFFFFF",
  headerStart: "#0E7C66",
  headerEnd: "#12A480",
  accent: "#25D366",
};

const DARK: ThemePalette = {
  bg: "#0A1410",
  surface: "#13241E",
  surfaceAlt: "#152A22",
  border: "#234B3E",
  text: "#E8F5EF",
  textSecondary: "#8FB3A6",
  textMuted: "#5E7D72",
  bubbleMine: "#0E7C66",
  bubbleMineText: "#FFFFFF",
  bubbleTheirs: "#1B2E27",
  bubbleTheirsText: "#E8F5EF",
  inputBg: "#1B2E27",
  headerStart: "#0A3D33",
  headerEnd: "#0E7C66",
  accent: "#2DD4A7",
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
