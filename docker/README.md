# head-machine on Docker (homelab)

Two services by default: `backend` (Express + MCP), `frontend` (nginx serving the built SPA + `/api/*` proxy). A third, `cloudflared`, is optional: see [Public access](#public-access-optional).

## One-time

```sh
bash docker/setup.sh
```

## Run

```sh
docker compose build
docker compose up -d
docker compose logs -f backend
```

- LAN: http://localhost:8080

Browsers allow the mic, camera and location only on `localhost` or HTTPS, so opening Gideon from another device needs HTTPS (a local reverse proxy with a certificate, or the tunnel below).

## Public access (optional)

**Gideon has no login.** Put one in front first, such as a Cloudflare Access policy, or anyone with the URL can use your API credit and connected accounts.

1. Create a Cloudflare tunnel and add `TUNNEL_TOKEN=...` to `backend/.env`.
2. Add an Access policy for the hostname, then point it at `http://frontend:80`.
3. Run `docker compose --profile public up -d`.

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
- Paths rewritten from `${BACKEND_DIR}/...` → `/app/backend/...`
- Playwright runs with `--headless` (no X server inside container)
- Everything else matches the host config

If you add/remove MCP servers for the container, edit `backend/mcp.servers.docker.json` and rebuild the backend image.

## Gotchas

- First Playwright call downloads ~200MB of Chromium into the container. Image rebuild loses it. Mount a volume at `/root/.cache/ms-playwright` if this becomes painful.
- Google MCP servers that need interactive OAuth won't complete the flow inside a container. Auth on the Mac first (`npm --workspace backend run auth -- gmail` / `calendar`), then the token cache is reused via the bind-mount.
- `backend/src/server.ts` watches `../extension` for the Chrome extension bridge. The container has an empty `/app/extension` so the watcher doesn't error; extension auto-reload won't work in this deployment.
