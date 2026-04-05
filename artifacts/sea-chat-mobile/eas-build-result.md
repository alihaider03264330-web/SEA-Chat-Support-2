# EAS Android Build Result

## Latest Build (v1.2.2 — PDF Download Fix)

- **Build ID**: e2650e70-4706-4be9-b0d1-272e0e4e6dfa
- **Platform**: Android
- **Profile**: preview
- **Distribution**: internal (APK)
- **Status**: IN PROGRESS ✅
- **Version**: 1.2.2
- **SDK Version**: 54.0.0
- **Account**: seachat
- **Started at**: 4/5/2026, 9:22:45 AM

## Build Links

**Build Dashboard / APK Download:**
https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/e2650e70-4706-4be9-b0d1-272e0e4e6dfa

## Root cause of previous build failures

All previous builds (497cb582, 14fb3e8a, d51f6109) failed during "Install dependencies" because EAS was archiving 30.6 MB — the entire workspace root — instead of just the mobile app. The fix: build from an isolated temp directory with only mobile source files, resulting in a 565 KB upload.

## Changes in v1.2.2

- **PDF save/open fixed:** PDFs are now downloaded to device cache first, then opened using a proper Android content URI (`getContentUriAsync`) instead of directly linking the server URL

---

## Previous Successful Build (v1.2.0)

- **Build ID**: af88318c-e433-4148-9036-8e7b24c16852
- **Status**: finished (SUCCESS)
- **APK**: https://expo.dev/artifacts/eas/nFbbx5A9SSPbWmEKq5KuXU.apk
- **Dashboard**: https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/af88318c-e433-4148-9036-8e7b24c16852

---

## Build Environment

- **EAS CLI**: v18.4.0
- **Account**: seachat (authenticated via EXPO_TOKEN)
- **Keystore**: remote Android credentials (default)
- **Distribution**: internal
- **Upload size**: 565 KB (source only, no node_modules)
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app
