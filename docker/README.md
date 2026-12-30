# head-machine on Docker (homelab)

Three services: `backend` (Express + MCP), `frontend` (nginx serving the built SPA + `/api/*` proxy), `cloudflared` (Cloudflare Tunnel for public HTTPS).

## One-time

```sh
bash docker/setup.sh
# Create a Cloudflare tunnel, add the token to backend/.env:
#   TUNNEL_TOKEN=eyJ...
# Point the tunnel's public hostname at service http://frontend:80
```

## Run

```sh
docker compose build
docker compose up -d
docker compose logs -f backend
```

- LAN: http://localhost:8080
- Public: whatever hostname you mapped in the Cloudflare tunnel

Cloudflare terminates TLS, so mic/camera/geolocation work (secure context).

## State

| Thing                        | Where                          |
|------------------------------|--------------------------------|
| LLM/TTS/STT API keys         | `backend/.env`                 |
| Google OAuth clients         | `backend/google-oauth*.json` (bind-mounted ro) |
| Gmail token cache            | `backend/.gmail-mcp/`          |
| Calendar token cache         | `backend/.google-calendar-mcp/` |
| MCP memory graph             | named volume `gideon-state` → `/app/backend/data/.memory.jsonl` |
| Conversation history         | ephemeral (lives in container; press `r` in UI to wipe) |

## MCP differences vs. local

`backend/mcp.servers.docker.json` is baked into the backend image as `mcp.servers.json`:
- Paths rewritten from `/Users/rishavacharya/...` → `/app/backend/...`
- Playwright runs with `--headless` (no X server inside container)
- Everything else matches the host config

If you add/remove MCP servers for the container, edit `backend/mcp.servers.docker.json` and rebuild the backend image.

## Gotchas

- First Playwright call downloads ~200MB of Chromium into the container. Image rebuild loses it. Mount a volume at `/root/.cache/ms-playwright` if this becomes painful.
- Google MCP servers that need interactive OAuth won't complete the flow inside a container. Auth on the Mac first (`npm --workspace backend run auth -- gmail` / `calendar`), then the token cache is reused via the bind-mount.
- `backend/src/server.ts` watches `../extension` for the Chrome extension bridge. The container has an empty `/app/extension` so the watcher doesn't error; extension auto-reload won't work in this deployment.
