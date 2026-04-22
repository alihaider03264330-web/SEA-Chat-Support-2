# SEA Chat Mobile - EAS Build Status

## Pending Build: v1.8.0

Code is ready and committed. The APK build itself runs on Expo's EAS cloud
service and must be triggered from your machine (or any environment logged in
as the `academy123456` Expo account). Run:

```bash
cd artifacts/sea-chat-mobile
npx eas-cli@latest build --platform android --profile production --non-interactive
```

Track the build at:
https://expo.dev/accounts/academy123456/projects/sea-chat-mobile/builds

### What's new in 1.8.0

1. **App rename** — display name is now **SEA CHAT APP**.
2. **White launcher icon background** — Android adaptive icon background
   changed from transparent (`#FFFFFF00`) to solid white (`#FFFFFF`).
3. **Direct Firebase Storage uploads** — large files (>= 2 MB) now upload
   straight to Firebase Storage (`gs://sea-chat-support.firebasestorage.app`),
   bypassing the Replit API server. Uses the SDK's native resumable upload, so
   network blips resume from the last byte rather than restarting.
4. **Chunked-to-API fallback** — if the Firebase upload fails for any reason
   (e.g. Storage rules misconfigured), the app silently falls back to the
   chunked + resumable upload path against the API server.
5. **Persistent upload queue with chunk-level resume** — every large upload is
   written to AsyncStorage before it starts and updated as chunks complete.
   If the OS kills the app, the upload is picked up on next launch and
   resumes from the last good chunk, not from zero.
6. **Sticky upload progress notification** — a low-importance notification
   shows the file name and live percentage while uploading, surviving screen
   lock and app backgrounding.
7. **Foreground-service permissions** — `FOREGROUND_SERVICE_DATA_SYNC` and
   `WAKE_LOCK` added to the manifest.
8. **Reply preview fix** — the WhatsApp-style reply quote now displays
   correctly for both sender and receiver, and the data is persisted in
   Postgres + broadcast over Socket.io.

### Firebase Storage setup required

For the direct-to-Storage path to actually work, you need to enable Firebase
Storage in the Firebase console for project `sea-chat-support` and set rules
that allow authenticated users to write. Suggested minimal rules:

```js
rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    match /chat/{folder}/{file} {
      allow read: if true;
      allow write: if request.auth != null
                   && request.resource.size < 200 * 1024 * 1024;
    }
  }
}
```

If Storage is not enabled, every large upload will simply fall back to the
existing chunked-to-API path — nothing breaks.

### Previous build (v1.7.3)

- Build ID: `2153af8f-6e50-400b-92c1-dea064484130`
- Reply labels, faster large-PDF uploads, transparent app icon, darker navy theme.

## IMPORTANT for users upgrading from old account builds

The signing keystore changed when we switched Expo accounts (from
`aliraza121212` to `academy123456`). Android refuses to install an APK signed
with a different key over an existing app, so users must **uninstall the old
SEA Chat app once** before installing v1.7.2 / v1.7.3 / v1.8.0. After that,
all future updates install normally.
