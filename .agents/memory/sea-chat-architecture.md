---
name: SEA CHAT mobile vs API-server architecture
description: Why the SEA CHAT mobile app cannot use the API server for chat/notifications, and how notifications are made to work serverlessly.
---

# SEA CHAT: two disconnected user systems

The SEA CHAT product has two **separate, non-synced** user/message systems:

- **Mobile app** (`artifacts/sea-chat-mobile`): users live in **Firebase** (Firestore profile + Auth). Their app-level `user.id` is a **numeric hash** of the Firebase UID (`uidToNumericId(uid)`), NOT the Firebase UID itself. Chat messages are written **directly to Firebase RTDB** (`/chats/{chatId}/messages`) and never POST to the API server.
- **API server** (`artifacts/api-server`): users live in **Postgres** (`usersTable`, serial auto-increment ids), populated only by the **web client** (`artifacts/sea-chat`). The web client routes messages through `POST /messages`, which is what emits socket `new_message` and sends Expo pushes.

**Consequence:** mobile users do NOT exist in Postgres, so `POST /users/push-token` (UPDATE … WHERE id = numericId) matches 0 rows, and the server never sees mobile messages. So mobile→mobile (and mobile→anyone) notifications can NEVER come from the API server.

## How mobile notifications were made to work (serverless)
**Decision:** deliver pushes entirely client-side within the Firebase architecture the mobile app already uses. See `artifacts/sea-chat-mobile/lib/pushNotify.ts`.
- Each device writes its Expo token to RTDB `/pushTokens/{numericId}` on registration; clears it on logout.
- On send, the **sender** reads the recipient's token from RTDB and POSTs to Expo's public push API (`https://exp.host/--/api/v2/push/send`) — fire-and-forget, only after the RTDB write is acked.
- Foreground heads-up is suppressed when the receiver is already viewing that sender's chat (module-level mirror of `activeChatId` read by the notification handler).
**Why:** the API-server path is structurally unavailable to mobile (above). Keys are the numeric `user.id` on both ends, so sender lookup and receiver storage match.

## RTDB rules caveat
`artifacts/sea-chat-mobile/firebase/database.rules.json` in the repo is **stale**: it scopes chats/presence by `auth.uid`, but the app actually keys everything by the numeric id (so those rules would deny real traffic). The **live deployed** rules are permissive (`auth != null`). New nodes (e.g. `/pushTokens`) should use `auth != null` to match reality, and the user must deploy rule changes to Firebase manually.

## EAS build access
EAS project owned by account `seachat` (projectId `65f3ee81-9e55-4527-ba31-76ad2f4dedec`). The `EXPO_TOKEN` secret authenticates as a DIFFERENT account (`academy123456`) → builds fail with "Entity not authorized". User must regenerate the token from the `seachat` account (or re-invite the other account) before any EAS build/submit will work.
