---
name: Building PDFs from images in Expo (SEA CHAT mobile)
description: How to generate image PDFs without OOM / blank pages in Expo Go
---

To turn images into a PDF in the mobile app (`expo-print` `Print.printToFileAsync`
on an HTML page of `<img>` tags), each page MUST be processed **sequentially** and
**downscaled + re-encoded to JPEG** first via `expo-image-manipulator`
(`manipulateAsync(uri, [{resize:{width:1600}}], {compress:0.6, format:JPEG, base64:true})`).
Also cap the number of pages.

**Why:** loading every image to base64 with `Promise.all` keeps N full-size images
in memory at once → realistic crash/freeze on mid-range phones and Expo Go.
And gallery picks can be HEIC/PNG/WebP, so a hardcoded `data:image/jpeg` data-URI
yields blank/failed pages — normalizing to JPEG fixes both at once.

**How to apply:** any future image→PDF or multi-image embedding feature in this app.
