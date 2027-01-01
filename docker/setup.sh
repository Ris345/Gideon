#!/usr/bin/env bash
# One-time prep so docker compose up has every file it bind-mounts.
set -euo pipefail

cd "$(dirname "$0")/.."

mkdir -p backend/.gmail-mcp backend/.google-calendar-mcp

for f in backend/google-oauth.json backend/google-oauth-desktop.json; do
  if [[ ! -f "$f" ]]; then
    echo "WARN: $f missing — the related Google MCP server will fail at boot (non-fatal)."
    echo "null" > "$f"
  fi
done

echo
echo "Setup done. Next:"
echo "  docker compose build"
echo "  docker compose up -d"
echo "  Local check:  http://localhost:8080"
echo "  Public access is off; see docker/README.md to turn it on."
