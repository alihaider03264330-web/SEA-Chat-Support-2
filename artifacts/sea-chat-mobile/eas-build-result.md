# EAS Android Build Result

## Latest Build (v1.3.0 — IN PROGRESS ⏳)

- **Build ID**: 94c313aa-df7c-46d6-abe9-1cf7edea3068
- **Platform**: Android
- **Profile**: production
- **Distribution**: internal (APK)
- **Status**: IN PROGRESS ⏳
- **Version**: 1.3.0
- **Account**: aliraza121212
- **Project ID**: 61b51e87-c46e-461e-915c-ce7e1b9146e6
- **Upload size**: 580 KB

## Build Dashboard

**Track progress & download APK when ready:**
https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile/builds/94c313aa-df7c-46d6-abe9-1cf7edea3068

## v1.3.0 Changes

- **4× faster uploads** — chunk size increased from 1 MB to 4 MB (fewer network round trips)
- **Parallel chunk uploads** — 3 chunks upload simultaneously instead of sequentially
- **True resume** — server chunk status is verified before resuming; restarts only missing chunks
- **Proper Cancel button** — labeled "Cancel" with red background, fully removes upload from queue
- **Online / Last seen** — header shows "Online" (green dot) or "Last seen X ago" using Firebase presence
- **Range request support** — file downloads use HTTP Range headers for fast, resumable streaming
- **Automatic chunk cleanup** — server removes stale chunk dirs older than 24 hours

---

## Previous Build (v1.3.0 attempt 1 — ERRORED ❌)

- **Build ID**: f666a0b7-0754-4263-879b-f5fdd38009de
- **Error**: Install dependencies phase — workspace monorepo files caused pnpm conflict

---

## Previous Build (v1.2.8 — FINISHED ✅)

- **Build ID**: e4348fbd-cbcc-4cda-b113-a4d51b9aedc1
- **Platform**: Android
- **Profile**: preview
- **Distribution**: internal (APK)
- **Status**: FINISHED ✅
- **Version**: 1.2.8

## APK Download (v1.2.8)

**Direct APK:**
https://expo.dev/artifacts/eas/ubqJqECQpPRjit2V667Q9i.apk

---

## Build Environment

- **EAS CLI**: v18.x
- **Account**: aliraza121212 (authenticated via EXPO_TOKEN)
- **Keystore**: YdZAQdUX1f (remote Android credentials)
- **Distribution**: internal
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app
