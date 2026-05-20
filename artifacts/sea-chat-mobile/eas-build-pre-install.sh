#!/usr/bin/env bash
set -euo pipefail

echo "[pre-install] Upgrading pnpm to 10.26.1..."
npm install -g pnpm@10.26.1
echo "[pre-install] pnpm version: $(pnpm --version)"
