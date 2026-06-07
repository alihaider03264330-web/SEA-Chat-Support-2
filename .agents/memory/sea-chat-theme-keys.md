---
name: SEA CHAT theme color-key naming
description: Why the mobile palette keys are named navy/gold but hold teal/green values
---

The SEA CHAT mobile palette (`artifacts/sea-chat-mobile/constants/colors.ts` `SEA` object,
and `contexts/ThemeContext.tsx` LIGHT/DARK) uses legacy key names like `navy`, `navyMid`,
`navyLight` (and previously gold `accent`) but the VALUES are now vibrant teal/green
(WhatsApp-style).

**Why:** hundreds of screens reference `SEA.navy` etc. Renaming the keys to teal-accurate
names would require touching nearly every file. The rebrand was done by swapping hex VALUES
only, keeping key names stable.

**How to apply:** when changing the brand colours again, edit the hex values in those two
files only — do NOT rename the keys. Treat `navy*` as "primary brand colour", not literally navy.
