# EAS Build — v1.7.1

## Status: Blocked by free-tier monthly limit

Submitted on April 21, 2026. EAS rejected the build with:

> This account has used its Android builds from the Free plan this month,
> which will reset in 9 days (on Fri May 01 2026).

The v1.7.0 code is fully ready (compiles, no new type errors). It can be
re-submitted any time after **May 1, 2026** with the same command:

```bash
cd artifacts/sea-chat-mobile && \
  EAS_NO_VCS=1 EAS_SKIP_AUTO_FINGERPRINT=1 EAS_BUILD_NO_EXPO_GO_WARNING=true \
  npx eas-cli build --platform android --profile production --non-interactive --no-wait
```

Alternative: upgrade the Expo account plan to build now.

## Previous build (v1.6.0)
Build ID `f458d7ba-c146-43ac-bc0a-2030e846ad5d` — submitted earlier in session,
includes edit/delete msgs, multi-image, admin login, copy, clickable links in admin.

## v1.7.1 changes (ready to ship)
1. **Bigger PDFs allowed**: server body limit raised from 50 MB → **250 MB**,
   so students/teachers can send large notes & books.
2. **Much faster uploads**:
   - Chunk size 2 MB → **8 MB** (a 100 MB PDF goes from 50 round-trips to 13).
   - Parallel chunks 5 → **8**.
   - Simple-upload threshold 10 MB → **50 MB** (uses native streaming for big files).
3. App version bumped to **1.7.1**.

## v1.7.0 changes (already in code)
1. Removed **Save** option from chat menu (and bookmark icons in bubbles).
2. **One-tap clickable links** in chat (LinkifiedText component).
3. **Faster image uploads**: ImagePicker quality lowered 0.6 → 0.4.
4. **Text + image in same message**: single image with caption now uses
   the bundled "images" payload (renders caption + image together).
5. **Reply-to-message**: long-press → Reply, banner above input shows
   the quoted message, tap on a reply quote scrolls to the original.
6. App version bumped to **1.7.0** in `app.json`.
