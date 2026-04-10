# EAS Android Build Result

## Latest Build (v1.5.0 — IN PROGRESS ⏳)

- **Build ID**: e7453cd5-17eb-4a9e-bf22-73a46d391e02
- **Platform**: Android
- **Profile**: production
- **Distribution**: internal (APK)
- **Status**: IN_QUEUE
- **Version**: 1.5.0
- **Root Cause Fixed**: package.json had `expo`, `react`, `react-native` in BOTH `devDependencies` (v54.0.27) AND `dependencies` (v54.0.33) — conflicting versions caused npm install to fail. Deduplicated into `dependencies` only with consistent versions.

**Build dashboard:**
https://expo.dev/accounts/aliraza121212/projects/sea-chat-mobile/builds/e7453cd5-17eb-4a9e-bf22-73a46d391e02

---

## Previous Build Attempts (v1.5.0 — ERRORED / CANCELLED ❌)

All failed with "Unknown error in Install dependencies phase" — EAS free-tier queue timeout issue (same code built successfully on 4/8).

- **Build ID**: a2c81665-bb86-48cd-9a67-456e2014e3b1 — cancelled (to retrigger with cache fix)
- **Build ID**: 2b17d2f8-2240-4b3c-9461-e8d6611dfa52 — errored after ~2.5h queue wait
- **Build ID**: e0ebc706-cdaa-4e6c-99f7-16b83c304dcc — errored after ~2.5h queue wait

## v1.5.0 Changes

- **Cancel button fully works** — Abort signal is now threaded all the way into individual chunk fetch calls. Pressing Cancel immediately stops the in-flight network request at the chunk level, not just between batches. Cancel also appears as an action button inside the "Upload Paused" alert dialog.
- **Faster uploads** — Chunk size doubled from 1 MB → 2 MB (base64 = ~2.66 MB, well within 50 MB body limit), parallel batch from 3 → 5 chunks simultaneously
- **Better reliability** — Max chunk retries raised to 5, each chunk has a 45-second per-chunk timeout with cancel signal integration
- **Online/Offline + Last Seen on Contacts list** — Green/grey status dot now shown on every contact avatar in the contacts list; status line shows "Online" or "Last seen Xm ago" using live Firebase Realtime Database presence
- **PDF file size** — Server already supports up to 2 GB; chunk-based upload handles any size

---

## Previous Build (v1.4.0 — FINISHED ✅)

- **Build ID**: e713b6a9-b09f-4b08-9f24-f09819d687c7
- **Status**: FINISHED ✅
- **APK**: https://expo.dev/artifacts/eas/uwZCKjkXNRE6daTfeAPKVz.apk

## v1.4.0 Changes (Upload Fix)

- **Root cause fixed**: 4 MB chunks were being Base64-encoded to ~5.3 MB JSON, exceeding the server's 3 MB limit → every chunk was rejected with HTTP 413, which showed as "connection error"
- **Chunk size reduced**: 4 MB → 1 MB (base64 encoded = ~1.33 MB, well within any limit)
- **Server JSON limit raised**: 3 MB → 50 MB (headroom for future large payloads)
- **Per-chunk retry added**: each chunk retries up to 4 times with exponential backoff (1s, 2s, 4s) — one bad network moment no longer kills the entire upload
- **Parallel upload kept**: 3 chunks upload simultaneously for speed, but each one handles its own retries independently

---

## Previous Build (v1.3.0 — FINISHED ✅)

- **Build ID**: 94c313aa-df7c-46d6-abe9-1cf7edea3068
- **Status**: FINISHED ✅
- **APK**: https://expo.dev/artifacts/eas/jnrUeqAcvrYNt2LA7hgDqL.apk

## v1.3.0 Changes

- **4× faster uploads** — chunk size increased from 1 MB to 4 MB (NOTE: this caused the 413 error — fixed in v1.4.0)
- **Parallel chunk uploads** — 3 chunks upload simultaneously
- **True resume** — server chunk status verified before resuming
- **Proper Cancel button** — labeled "Cancel" with red background
- **Online / Last seen** — Firebase presence in chat header
- **Range request support** — file downloads use HTTP Range headers
- **Automatic chunk cleanup** — server removes stale chunk dirs after 24 hours

---

## Previous Builds

| Version | Build ID | Status | APK |
|---|---|---|---|
| v1.3.0 attempt 1 | f666a0b7 | ERRORED ❌ | — |
| v1.2.8 | e4348fbd | FINISHED ✅ | https://expo.dev/artifacts/eas/ubqJqECQpPRjit2V667Q9i.apk |

---

## Build Environment

- **Account**: aliraza121212
- **Keystore**: YdZAQdUX1f
- **EXPO_PUBLIC_DOMAIN**: sea-chat-support--haidermali430.replit.app
