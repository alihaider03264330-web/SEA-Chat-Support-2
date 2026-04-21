# EAS Build — v1.7.1 (academy123456 account)

## Status: Submitted & queued

The mobile app has been switched to a new Expo account: **academy123456**
(previous owner was `aliraza121212`, which had hit its monthly free-tier
build limit until May 1, 2026).

A brand-new EAS project was created automatically: `@academy123456/sea-chat-mobile`
(project ID `502e4b01-fa44-40d3-9608-818cdf16037b`), and a new Android signing
keystore was generated in the cloud.

### ⚠️ Important — fresh install required
Because the keystore changed, this APK is signed with a **different key** than
the previous v1.6.0 build. End users must **uninstall the old app first**
before installing v1.7.1, otherwise Android will block the install with a
"signature mismatch" error.

### Build IDs (both v1.7.1, both submitted)
- **Primary**: `81e08624-f7c8-40ee-9ba3-d8821110fdb9`
  https://expo.dev/accounts/academy123456/projects/sea-chat-mobile/builds/81e08624-f7c8-40ee-9ba3-d8821110fdb9
- Duplicate (can be cancelled in dashboard): `9a341ad7-2ea8-4644-9730-e34d12eaeaa3`
  https://expo.dev/accounts/academy123456/projects/sea-chat-mobile/builds/9a341ad7-2ea8-4644-9730-e34d12eaeaa3

Open either link to watch progress and download the APK once finished
(typical wait on free tier: 15–45 min in queue + ~10 min build).

## v1.7.1 changes shipped
1. **Bigger PDFs allowed**: server body limit raised 50 MB → 250 MB.
2. **Much faster uploads**: chunk size 2 MB → 8 MB, parallel chunks 5 → 8,
   simple-upload threshold 10 MB → 50 MB.
3. **Removed Save** option from chat menu (and bookmark icons in bubbles).
4. **One-tap clickable links** in chat.
5. **Faster image uploads** (lower default ImagePicker quality).
6. **Text + image in same message** (caption support).
7. **Reply-to-message** with quoted preview banner & jump-to-original.

## Re-build command (for future updates)
```bash
cd artifacts/sea-chat-mobile && \
  EXPO_TOKEN='<academy123456_token>' \
  EAS_NO_VCS=1 EAS_SKIP_AUTO_FINGERPRINT=1 EAS_BUILD_NO_EXPO_GO_WARNING=true \
  npx eas-cli build --platform android --profile production --non-interactive --no-wait
```
