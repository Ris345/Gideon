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

if ! grep -q "^TUNNEL_TOKEN=" backend/.env 2>/dev/null; then
  cat <<EOF

TUNNEL_TOKEN is not set in backend/.env.

To create one:
  1. https://one.dash.cloudflare.com/ → Zero Trust → Networks → Tunnels → Create tunnel.
  2. Pick "Cloudflared", name it (e.g. "gideon"), copy the token.
  3. Add a public hostname pointing at service "http://frontend:80".
  4. Append to backend/.env (cloudflared reads TUNNEL_TOKEN from env):
       TUNNEL_TOKEN=eyJ...
EOF
fi

echo
echo "Setup done. Next:"
echo "  docker compose build"
echo "  docker compose up -d"
echo "  Local check:  http://localhost:8080"
