# EAS Android Build Result

## Latest Build (v1.2.0 — Media Simplification + Upload Queue Fix)

- **Build ID**: af88318c-e433-4148-9036-8e7b24c16852
- **Platform**: Android
- **Profile**: preview
- **Build Type**: APK
- **Status**: finished (SUCCESS)
- **Version**: 1.2.0
- **SDK Version**: 54.0.0
- **Account**: seachat

## Build Links

**APK Direct Download:**
https://expo.dev/artifacts/eas/nFbbx5A9SSPbWmEKq5KuXU.apk

**Build Dashboard / Logs:**
https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/af88318c-e433-4148-9036-8e7b24c16852

## Changes in this build

- **Media buttons simplified:** Images open fullscreen with one "Save to Gallery" button; PDFs have one "Open & Save" button; Videos show a download icon thumbnail + "Save to Gallery" button — all single-tap actions
- **Upload race condition fixed:** `isGlobalQueueProcessing()` guard prevents duplicate concurrent uploads when both AuthContext and chat screen attempt to process the queue simultaneously
- **Duplicate AppState listener removed:** AuthContext already handles background upload resumption globally — the chat screen no longer duplicates this
- **`isGlobalQueueProcessing()` exported** from uploadQueue.ts for safe cross-context coordination

---

## Previous Build (v1.2.0 — Admin Firebase Delete + Upload Queue)

- **Build ID**: 2846a609-c99e-4178-bfbc-0f7569e4c25b
- **Status**: finished (SUCCESS)
- **APK**: https://expo.dev/artifacts/eas/5YsFvitdr1p1zmxUMnKUbx.apk
- **Dashboard**: https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/2846a609-c99e-4178-bfbc-0f7569e4c25b

---

## Build Environment

- **EAS CLI**: v18.4.0
- **Account**: seachat (authenticated via EXPO_TOKEN)
- **Keystore**: remote Android credentials (default, from Expo server)
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app (from eas.json preview env)
- **Git**: standalone repo inside `artifacts/sea-chat-mobile/` (1.1 MB archive)
