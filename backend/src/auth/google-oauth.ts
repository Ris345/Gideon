/**
 * One-shot Google OAuth runner. Replaces the per-MCP-server auth scripts.
 *
 * Why this exists: the gongrzhe gmail-mcp (and some others) do NOT pass
 * access_type=offline + prompt=consent, so Google frequently returns an access
 * token without a refresh token — the MCP works for ~1 hour then dies with
 * "No refresh token is set". This script always requests both, guaranteeing a
 * refresh token is issued, and writes the credentials in the exact JSON shape
 * each server expects.
 *
 * Invoke via: `npm --workspace backend run auth -- <profile>`
 */

import { OAuth2Client } from "google-auth-library";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import open from "open";

export interface AuthProfile {
  name: string;
  oauthClientJson: string;     // path to OAuth client JSON downloaded from Google Cloud
  credentialsOut: string;      // path where tokens should be written
  scopes: string[];
  redirectUri: string;         // must match a URI registered on the OAuth client (for Web app type)
}

export async function runOAuth(p: AuthProfile): Promise<void> {
  if (!existsSync(p.oauthClientJson)) {
    throw new Error(`OAuth client JSON not found at ${p.oauthClientJson}. Download from Google Cloud Console → Clients.`);
  }
  const raw = JSON.parse(readFileSync(p.oauthClientJson, "utf8"));
  const section = raw.web ?? raw.installed;
  if (!section?.client_id || !section?.client_secret) {
    throw new Error(`${p.oauthClientJson} is not a valid OAuth client JSON (missing client_id/client_secret).`);
  }

  const oauth2 = new OAuth2Client(section.client_id, section.client_secret, p.redirectUri);
  const url = oauth2.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: p.scopes,
  });

  const callbackUrl = new URL(p.redirectUri);
  const callbackPort = Number(callbackUrl.port) || (callbackUrl.protocol === "https:" ? 443 : 80);
  const callbackPath = callbackUrl.pathname;

  const code: string = await new Promise((resolveCode, rejectCode) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? "/", `http://localhost:${callbackPort}`);
      if (reqUrl.pathname !== callbackPath) {
        res.writeHead(404); res.end("not found"); return;
      }
      const c = reqUrl.searchParams.get("code");
      const err = reqUrl.searchParams.get("error");
      if (err || !c) {
        res.writeHead(400, { "Content-Type": "text/html" });
        res.end(`<h1>Auth failed</h1><pre>${err ?? "no code"}</pre>`);
        server.close();
        rejectCode(new Error(`google rejected: ${err ?? "no code"}`));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<h1>Gideon auth: ${p.name} — success ✓</h1><p>You can close this tab.</p>`);
      server.close();
      resolveCode(c);
    });
    server.listen(callbackPort, () => {
      console.log(`[auth:${p.name}] listening on ${p.redirectUri}`);
      console.log(`[auth:${p.name}] opening browser; if it doesn't open, visit:\n  ${url}`);
      open(url).catch(() => {});
    });
    server.on("error", (e) => {
      if ((e as NodeJS.ErrnoException).code === "EADDRINUSE") {
        rejectCode(new Error(`port ${callbackPort} is in use. Kill it: lsof -ti:${callbackPort} | xargs kill`));
      } else {
        rejectCode(e);
      }
    });
  });

  const { tokens } = await oauth2.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error("Google didn't return a refresh_token. Revoke the app at https://myaccount.google.com/permissions and try again.");
  }
  mkdirSync(dirname(p.credentialsOut), { recursive: true });
  writeFileSync(p.credentialsOut, JSON.stringify(tokens, null, 2));
  console.log(`[auth:${p.name}] ✓ wrote credentials to ${p.credentialsOut}`);
  console.log(`[auth:${p.name}]   refresh_token present: ${Boolean(tokens.refresh_token)}`);
}

// Profile definitions — one per MCP server that needs tokens.
const BACKEND_ROOT = resolve(import.meta.dirname, "..", "..");

export const PROFILES: Record<string, AuthProfile> = {
  gmail: {
    name: "gmail",
    oauthClientJson: resolve(BACKEND_ROOT, "google-oauth.json"),       // Web client
    credentialsOut:  resolve(BACKEND_ROOT, ".gmail-mcp/credentials.json"),
    scopes: [
      "https://mail.google.com/",
    ],
    redirectUri: "http://localhost:3000/oauth2callback",
  },
};

// CLI entry: `tsx src/auth/google-oauth.ts gmail`
if (import.meta.url === `file://${process.argv[1]}`) {
  const which = process.argv[2];
  const p = PROFILES[which];
  if (!p) {
    console.error(`usage: tsx src/auth/google-oauth.ts <profile>`);
    console.error(`available: ${Object.keys(PROFILES).join(", ")}`);
    process.exit(1);
  }
  runOAuth(p).catch((e) => { console.error(`[auth] ${(e as Error).message}`); process.exit(1); });
}
