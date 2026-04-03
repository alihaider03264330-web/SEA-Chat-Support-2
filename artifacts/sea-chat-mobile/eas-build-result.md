# EAS Android Build Result

## Build Details

- **Build ID**: b0f0d6c4-6e2f-4c4f-a510-5815373a3eb8
- **Platform**: Android
- **Profile**: production
- **Status**: finished (SUCCESS)
- **Version**: 1.2.0
- **SDK Version**: 54.0.0
- **Account**: alibhai2323
- **Started**: 4/3/2026, 9:42:45 PM
- **Finished**: 4/3/2026, 10:05:17 PM

## Download Links

**APK Download URL:**
https://expo.dev/artifacts/eas/nRgoqBjCyRFFCgjDSxk12o.apk

**Build Dashboard / Logs:**
https://expo.dev/accounts/alibhai2323/projects/sea-chat-mobile/builds/b0f0d6c4-6e2f-4c4f-a510-5815373a3eb8

## What Was Fixed to Enable the Build

The app's `package.json` used pnpm monorepo-specific syntax that EAS Build servers cannot resolve:
- `catalog:` version references replaced with real version numbers (react: 19.1.0, react-dom: 19.1.0, @tanstack/react-query: ^5.90.21, zod: ^3.25.76)
- `workspace:*` reference to `@workspace/api-client-react` removed (package not imported anywhere in app code)
- `tsconfig.json` project reference to `../../lib/api-client-react` removed (path doesn't exist on EAS servers)
- Package name changed from `@workspace/sea-chat-mobile` to `sea-chat-mobile`
- Owner changed from `waqs` to `alibhai2323` in `app.json`
- EAS project ID updated to `aa61743a-46c3-4283-8731-e2ea168a19d4` (under alibhai2323 account)
