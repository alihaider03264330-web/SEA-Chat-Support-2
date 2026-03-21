#!/usr/bin/env bash
set -e

# ─── Colors ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

echo ""
echo -e "${BOLD}${CYAN}╔══════════════════════════════════════════╗${NC}"
echo -e "${BOLD}${CYAN}║       SEA Chat APK Builder v1.0          ║${NC}"
echo -e "${BOLD}${CYAN}╚══════════════════════════════════════════╝${NC}"
echo ""

# ─── 1. Check EXPO_TOKEN ──────────────────────────────────────────────────────
if [ -z "$EXPO_TOKEN" ]; then
  echo -e "${RED}✗ EXPO_TOKEN is not set.${NC}"
  echo ""
  echo -e "${YELLOW}To get your token:${NC}"
  echo "  1. Go to https://expo.dev → sign in or create free account"
  echo "  2. Click your profile → Account Settings → Access Tokens"
  echo "  3. Click 'Create Token', copy the value"
  echo "  4. In Replit: open Secrets (🔒 icon) → add EXPO_TOKEN"
  echo "  5. Re-run this script"
  echo ""
  exit 1
fi

echo -e "${GREEN}✓ EXPO_TOKEN found${NC}"

# ─── 2. Detect current domain ─────────────────────────────────────────────────
DOMAIN="${REPLIT_DEV_DOMAIN:-}"
if [ -z "$DOMAIN" ]; then
  echo -e "${RED}✗ Could not detect Replit domain.${NC}"
  exit 1
fi
echo -e "${GREEN}✓ Domain: ${DOMAIN}${NC}"

# ─── 3. Update eas.json with current domain ───────────────────────────────────
EAS_JSON="artifacts/sea-chat-mobile/eas.json"
echo -e "${YELLOW}→ Updating eas.json with current domain...${NC}"

cat > "$EAS_JSON" << EOF
{
  "cli": {
    "version": ">= 14.0.0",
    "appVersionSource": "local"
  },
  "build": {
    "preview": {
      "android": {
        "buildType": "apk"
      },
      "env": {
        "EXPO_PUBLIC_DOMAIN": "${DOMAIN}"
      }
    },
    "production": {
      "android": {
        "buildType": "app-bundle"
      },
      "env": {
        "EXPO_PUBLIC_DOMAIN": "${DOMAIN}"
      }
    }
  },
  "submit": {
    "production": {}
  }
}
EOF

echo -e "${GREEN}✓ eas.json updated${NC}"

# ─── 4. Verify EAS CLI ────────────────────────────────────────────────────────
if ! command -v eas &> /dev/null; then
  echo -e "${YELLOW}→ Installing EAS CLI...${NC}"
  npm install -g eas-cli
fi
echo -e "${GREEN}✓ EAS CLI ready: $(eas --version)${NC}"

# ─── 5. Verify login ─────────────────────────────────────────────────────────
echo -e "${YELLOW}→ Checking Expo account...${NC}"
WHO=$(EXPO_TOKEN=$EXPO_TOKEN eas whoami 2>&1 || true)
if echo "$WHO" | grep -q "Not logged in"; then
  echo -e "${RED}✗ EXPO_TOKEN is invalid or expired. Please create a new token.${NC}"
  exit 1
fi
echo -e "${GREEN}✓ Logged in as: ${WHO}${NC}"

# ─── 6. Run the build ─────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}${CYAN}Starting EAS Build for Android (APK)...${NC}"
echo -e "${YELLOW}This usually takes 10–20 minutes on Expo's servers.${NC}"
echo -e "${YELLOW}You can close this and check status at: https://expo.dev/accounts/_/projects/sea-chat-mobile/builds${NC}"
echo ""

cd artifacts/sea-chat-mobile

BUILD_OUTPUT=$(EXPO_TOKEN=$EXPO_TOKEN eas build \
  --platform android \
  --profile preview \
  --non-interactive \
  --json 2>&1 | tee /dev/stderr)

cd ../..

# ─── 7. Extract download URL ──────────────────────────────────────────────────
APK_URL=$(echo "$BUILD_OUTPUT" | grep -oP 'https://[^\s"]+\.apk' | head -1 || true)

echo ""
echo -e "${BOLD}${CYAN}╔══════════════════════════════════════════╗${NC}"
if [ -n "$APK_URL" ]; then
  echo -e "${BOLD}${GREEN}║   ✓ BUILD COMPLETE — APK READY!          ║${NC}"
  echo -e "${BOLD}${CYAN}╚══════════════════════════════════════════╝${NC}"
  echo ""
  echo -e "${BOLD}APK Download Link:${NC}"
  echo -e "${GREEN}${APK_URL}${NC}"
  echo ""
  echo -e "${YELLOW}Install on Android: Download the file → open it → tap Install${NC}"
else
  echo -e "${BOLD}${YELLOW}║   Build submitted to Expo servers        ║${NC}"
  echo -e "${BOLD}${CYAN}╚══════════════════════════════════════════╝${NC}"
  echo ""
  echo -e "${YELLOW}Check your build status at:${NC}"
  echo -e "${CYAN}https://expo.dev/accounts/_/projects/sea-chat-mobile/builds${NC}"
  echo ""
  echo -e "The APK download link will appear there once the build finishes."
fi
