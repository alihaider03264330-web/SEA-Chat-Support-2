# EAS Android Build Result

## Latest Build (v1.3.0 — NEEDS TRIGGER ⚠️)

All code changes are ready. To trigger the APK build, set a valid `EXPO_TOKEN` in Replit Secrets, then run:

```
cd artifacts/sea-chat-mobile && npx eas-cli@latest build --platform android --profile production --non-interactive --no-wait
```

Or trigger directly from: https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile

## v1.3.0 Changes

- **4× faster uploads** — chunk size increased from 1 MB to 4 MB (fewer round trips)
- **Parallel chunk uploads** — 3 chunks upload simultaneously instead of sequentially
- **True resume** — server chunk status is verified before resuming; restarts only missing chunks
- **Proper Cancel button** — labeled "Cancel" with red background, fully removes upload from queue
- **Online / Last seen** — header now shows "Online" (green dot) or "Last seen X ago" using Firebase presence
- **Range request support** — file downloads use HTTP Range headers for fast, resumable streaming
- **Automatic chunk cleanup** — server removes stale chunk dirs older than 24 hours

---

## Previous Build (v1.2.9 — IN PROGRESS ⏳)

- **Build ID**: 51c5bfd8-c226-4fc4-8020-cdfebfdd6170
- **Platform**: Android
- **Profile**: production
- **Distribution**: internal (APK)
- **Status**: IN PROGRESS ⏳
- **Version**: 1.2.9
- **Account**: aliraza121212
- **Project ID**: 61b51e87-c46e-461e-915c-ce7e1b9146e6

## Build Dashboard

**Track progress & download APK when ready:**
https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile/builds/51c5bfd8-c226-4fc4-8020-cdfebfdd6170

---

## Previous Build (v1.2.8 — FINISHED ✅)

- **Build ID**: e4348fbd-cbcc-4cda-b113-a4d51b9aedc1
- **Platform**: Android
- **Profile**: preview
- **Distribution**: internal (APK)
- **Status**: FINISHED ✅
- **Version**: 1.2.8
- **SDK Version**: 54.0.0
- **Account**: aliraza121212
- **Project ID**: 61b51e87-c46e-461e-915c-ce7e1b9146e6

## APK Download

**Direct APK:**
https://expo.dev/artifacts/eas/ubqJqECQpPRjit2V667Q9i.apk

**Build Dashboard:**
https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile/builds/e4348fbd-cbcc-4cda-b113-a4d51b9aedc1

---

## Build Environment

- **EAS CLI**: v18.x
- **Account**: aliraza121212 (authenticated via EXPO_TOKEN)
- **Keystore**: YdZAQdUX1f (remote Android credentials)
- **Distribution**: internal
- **Upload size**: ~1.1 MB (source only, no node_modules)
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app
