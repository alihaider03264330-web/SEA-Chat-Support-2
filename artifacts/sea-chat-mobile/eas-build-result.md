# EAS Android Build Result

## Latest Build (v1.2.2 — PDF Download Fix)

- **Build ID**: 14fb3e8a-e32e-46c0-afd8-d43ae2a2385f
- **Platform**: Android
- **Profile**: preview
- **Distribution**: internal (APK)
- **Status**: building / queued
- **Version**: 1.2.2
- **SDK Version**: 54.0.0
- **Account**: seachat

## Build Links

**Build Dashboard / APK Download:**
https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/14fb3e8a-e32e-46c0-afd8-d43ae2a2385f

## Changes in this build

- **PDF save/open fixed:** PDFs are now downloaded to the device cache first, then opened using a proper Android content URI (`getContentUriAsync`) instead of raw-linking the server URL — this fixes the crash/error when tapping "Open & Save" on a received PDF
- Falls back to direct URL if content URI can't be opened

---

## Previous Build (v1.2.1 — Download Crash + Pending Upload Banner)

- **Build ID**: 497cb582-7a3b-4cad-97cd-26dee048d190
- **Status**: building
- **Dashboard**: https://expo.dev/accounts/seachat/projects/sea-chat-mobile/builds/497cb582-7a3b-4cad-97cd-26dee048d190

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
- **Distribution**: internal
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app (from eas.json preview env)
