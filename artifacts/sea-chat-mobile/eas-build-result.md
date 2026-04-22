# SEA Chat Mobile - EAS Build Status

## Latest Build: v1.7.3 (April 22, 2026)

- **Build ID**: `2153af8f-6e50-400b-92c1-dea064484130`
- **Account**: `academy123456`
- **Status**: Submitted to EAS queue
- **Track here**: https://expo.dev/accounts/academy123456/projects/sea-chat-mobile/builds/2153af8f-6e50-400b-92c1-dea064484130

### What's new in 1.7.3
1. **Reply labels like WhatsApp** - replied-to message header now shows "You" if you sent the original, otherwise the other person's name (instead of always "Reply").
2. **Faster large-PDF uploads** - lowered the streaming-upload threshold from 50MB to 2MB so almost every file uses native streaming (no base64 memory overhead).
3. **Transparent app icon** - Android adaptive icon background is now transparent so the SEA logo shows directly on the launcher background.
4. **Darker navy theme** - primary navy deepened from `#1B3A6F` to `#0A1F4D` for stronger contrast against the orange accent.

### Previous build (v1.7.2)
- Build ID: `774032e1-2691-413c-ab37-99e7508906ba`
- Admin user-delete cascade fix, WhatsApp swipe-to-reply gesture, parallel chunked upload (16MB × 12).

## IMPORTANT for users upgrading from old account builds
The signing keystore changed when we switched Expo accounts (from `aliraza121212` to `academy123456`). Android refuses to install an APK signed with a different key over an existing app, so users must **uninstall the old SEA Chat app once** before installing v1.7.2 / v1.7.3. After that, all future updates install normally.
