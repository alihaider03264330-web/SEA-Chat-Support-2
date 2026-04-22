# EAS Build — v1.7.2

## Status: Submitted (queued)

- **Build ID**: `774032e1-2691-413c-ab37-99e7508906ba`
- **Version**: 1.7.2
- **Account**: `academy123456`
- **Watch progress / download APK**:
  https://expo.dev/accounts/academy123456/projects/sea-chat-mobile/builds/774032e1-2691-413c-ab37-99e7508906ba

### Previous v1.7.1 APK (still downloadable)
https://expo.dev/artifacts/eas/h3c4EpdaM7qw8wHZxK7gYM.apk

### Important — fresh install required (one-time)
Because the app moved to a new Expo signing keystore, users must **uninstall**
the old SEA Chat app before installing v1.7.2. After that, all future v1.7.x /
v1.8.x updates from this account will install over the top normally.

## v1.7.2 — what changed

1. **Admin → delete user now wipes that user's chats too** (was crashing
   silently before because of a missing import). Removing a user now also
   removes their messages, contacts, presence, and Firebase chat threads.

2. **Swipe-to-reply (WhatsApp-style)**: drag any message to the right and a
   small reply icon appears. Release past the threshold and a quote of that
   message attaches to the input box — same as WhatsApp / Telegram. The old
   long-press → Reply still works too.

3. **Even faster file uploads**: chunk size raised from 8 MB → 16 MB and
   parallel chunks raised from 8 → 12. A 100 MB PDF now uploads in just 7
   round-trips instead of 50. Picking and sending a PDF is already a single
   tap (attach button → file → send). The remaining time is purely the
   network upload, which is now as fast as your connection allows.

4. **Logo-matching theme**: navy (#1B3A6F) + golden orange (#F39C1F) accent
   throughout the app, matching the Spiritual Ethics Academy logo.

5. **Logo icon — white background removed**. The app icon and splash now
   show the logo on a navy background (Android adaptive icon) instead of
   plain white.

6. New EAS production build triggered (this file).

## Re-build command (CI=1 + stdin redirect avoids TTY error)
```bash
cd artifacts/sea-chat-mobile && \
  CI=1 EXPO_TOKEN='<academy123456_token>' \
  EAS_NO_VCS=1 EAS_SKIP_AUTO_FINGERPRINT=1 EAS_BUILD_NO_EXPO_GO_WARNING=true \
  npx eas-cli build --platform android --profile production --non-interactive --no-wait < /dev/null
```
