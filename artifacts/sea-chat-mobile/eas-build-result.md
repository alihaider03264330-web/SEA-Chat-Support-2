# EAS Android Build Result

## Latest Build (v1.2.8 — Retry duplicate fix)

- **Build ID**: e4348fbd-cbcc-4cda-b113-a4d51b9aedc1
- **Platform**: Android
- **Profile**: preview
- **Distribution**: internal (APK)
- **Status**: IN PROGRESS ✅
- **Version**: 1.2.8
- **SDK Version**: 54.0.0
- **Account**: aliraza121212
- **Project ID**: 61b51e87-c46e-461e-915c-ce7e1b9146e6

## Build Links

**Build Dashboard / APK Download:**
https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile/builds/e4348fbd-cbcc-4cda-b113-a4d51b9aedc1

## Changes in v1.2.8

- **Duplicate file on Retry fixed:** Added concurrency lock so only one upload runs at a time — prevents double Firebase push when Retry and auto-queue both fire simultaneously
- **Progress indicator fixed:** Retry no longer snaps back to 1% — progress now reflects real XHR events from the start

---

## Previous Build (v1.2.7 — New Account Migration)

- **Build ID**: d30d27b4-5abc-4839-8a6e-64b4b1a5de0c
- **Account**: aliraza121212
- **Dashboard**: https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile/builds/d30d27b4-5abc-4839-8a6e-64b4b1a5de0c

---

## Build Environment

- **EAS CLI**: v17.x
- **Account**: aliraza121212 (authenticated via EXPO_TOKEN)
- **Keystore**: YdZAQdUX1f (remote Android credentials)
- **Distribution**: internal
- **Upload size**: ~1.1 MB (source only, no node_modules)
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app
