# EAS Android Build Result

## Latest Build (v1.2.1 — Fix Download Crash + Pending Upload Banner)

- **Build ID**: 98bcf2be-9cf4-4a0b-a507-e0781169b547
- **Platform**: Android
- **Profile**: preview
- **Build Type**: APK
- **Status**: queued / building
- **Version**: 1.2.1
- **SDK Version**: 54.0.0
- **Account**: seachat

## Build Links

**Build Dashboard / Logs:**
https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/98bcf2be-9cf4-4a0b-a507-e0781169b547

**APK Direct Download (available once build finishes):**
Check the dashboard above — the APK link appears when status is "finished"

## Changes in this build

- **Download crash fixed:** Removed `expo-sharing` (incompatible with Expo SDK 54 — caused `NoSuchMethodError: getFilePermission()` crash). Replaced with `expo-media-library` for saving images/videos directly to gallery, and `Linking.openURL` for PDFs/other files
- **Pending upload banner fixed:** The "Pending upload — will send when connection is restored" banner now correctly shows/hides based on actual queue state — it no longer gets stuck showing when the global queue processor is running and returns early

---

## Previous Build (v1.2.0 — Media Simplification + Upload Queue Fix)

- **Build ID**: af88318c-e433-4148-9036-8e7b24c16852
- **Status**: finished (SUCCESS)
- **APK**: https://expo.dev/artifacts/eas/nFbbx5A9SSPbWmEKq5KuXU.apk
- **Dashboard**: https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/af88318c-e433-4148-9036-8e7b24c16852

---

## Build Environment

- **EAS CLI**: v18.4.0
- **Account**: seachat (authenticated via EXPO_TOKEN)
- **Keystore**: remote Android credentials (default, from Expo server)
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app (from eas.json preview env)
