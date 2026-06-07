import React, { useState, useRef } from "react";
import {
  Modal,
  View,
  Pressable,
  Text,
  ActivityIndicator,
  ScrollView,
  useWindowDimensions,
  Alert,
} from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import {
  GestureHandlerRootView,
  GestureDetector,
  Gesture,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  runOnJS,
} from "react-native-reanimated";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library";

function ZoomableImage({
  uri,
  width,
  height,
  onZoomChange,
}: {
  uri: string;
  width: number;
  height: number;
  onZoomChange: (zoomed: boolean) => void;
}) {
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const savedTx = useSharedValue(0);
  const savedTy = useSharedValue(0);

  const reset = () => {
    scale.value = withTiming(1);
    tx.value = withTiming(0);
    ty.value = withTiming(0);
    savedScale.value = 1;
    savedTx.value = 0;
    savedTy.value = 0;
  };

  const pinch = Gesture.Pinch()
    .onUpdate((e) => {
      scale.value = Math.max(1, savedScale.value * e.scale);
    })
    .onEnd(() => {
      savedScale.value = scale.value;
      if (scale.value <= 1) {
        reset();
        runOnJS(onZoomChange)(false);
      } else {
        runOnJS(onZoomChange)(true);
      }
    });

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (scale.value > 1) {
        tx.value = savedTx.value + e.translationX;
        ty.value = savedTy.value + e.translationY;
      }
    })
    .onEnd(() => {
      savedTx.value = tx.value;
      savedTy.value = ty.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.value > 1) {
        reset();
        runOnJS(onZoomChange)(false);
      } else {
        scale.value = withTiming(2.5);
        savedScale.value = 2.5;
        runOnJS(onZoomChange)(true);
      }
    });

  const composed = Gesture.Exclusive(doubleTap, Gesture.Simultaneous(pinch, pan));

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.View
        style={{ width, height, justifyContent: "center", alignItems: "center" }}
      >
        <Animated.View style={animStyle}>
          <Image
            source={{ uri }}
            style={{ width, height: height * 0.82 }}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={150}
          />
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

export default function ZoomableImageViewer({
  visible,
  urls,
  initialIndex = 0,
  onClose,
}: {
  visible: boolean;
  urls: string[];
  initialIndex?: number;
  onClose: () => void;
}) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [index, setIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);
  const [saving, setSaving] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  React.useEffect(() => {
    if (visible) {
      setIndex(initialIndex);
      setZoomed(false);
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ x: initialIndex * screenW, animated: false });
      });
    }
  }, [visible, initialIndex, screenW]);

  const saveCurrent = async () => {
    const url = urls[index];
    if (!url || saving) return;
    try {
      setSaving(true);
      const perm = await MediaLibrary.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert("Permission needed", "Allow photo access to save images.");
        return;
      }
      const ext = url.split("?")[0].split(".").pop()?.slice(0, 4) || "jpg";
      const localPath = `${FileSystem.cacheDirectory}seachat_${Date.now()}.${ext}`;
      const res = await FileSystem.downloadAsync(url, localPath);
      const asset = await MediaLibrary.createAssetAsync(res.uri);
      await MediaLibrary.createAlbumAsync("SEA CHAT", asset, false).catch(() => {});
      Alert.alert("Saved", "Image saved to your gallery.");
    } catch {
      Alert.alert("Could not save", "Something went wrong while saving the image.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.98)" }}>
          <ScrollView
            ref={scrollRef}
            horizontal
            pagingEnabled
            scrollEnabled={!zoomed}
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => {
              const i = Math.round(e.nativeEvent.contentOffset.x / screenW);
              setIndex(i);
              setZoomed(false);
            }}
          >
            {urls.map((u, i) => (
              <ZoomableImage
                key={`${visible}-${i}`}
                uri={u}
                width={screenW}
                height={screenH}
                onZoomChange={setZoomed}
              />
            ))}
          </ScrollView>

          {/* Close */}
          <Pressable
            style={{ position: "absolute", top: 48, right: 18, zIndex: 10, padding: 10, backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 24 }}
            onPress={onClose}
            hitSlop={8}
          >
            <Feather name="x" size={24} color="#fff" />
          </Pressable>

          {/* Save */}
          <Pressable
            style={{ position: "absolute", top: 48, left: 18, zIndex: 10, padding: 10, backgroundColor: "rgba(255,255,255,0.15)", borderRadius: 24 }}
            onPress={saveCurrent}
            hitSlop={8}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Feather name="download" size={22} color="#fff" />
            )}
          </Pressable>

          {/* Counter */}
          {urls.length > 1 && (
            <View style={{ position: "absolute", bottom: 40, alignSelf: "center", backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5 }}>
              <Text style={{ color: "#fff", fontSize: 13, fontFamily: "Inter_500Medium" }}>
                {index + 1} / {urls.length}
              </Text>
            </View>
          )}
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
