/**
 * Startup-time validation of Google credential files.
 * Prints a visible banner for any missing / broken ones with the exact command
 * to fix, so the user doesn't learn about the problem mid-conversation.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { PROFILES } from "./google-oauth.js";

interface Issue { profile: string; message: string; fix: string }

export function checkGoogleCreds(): void {
  const issues: Issue[] = [];

  for (const [name, p] of Object.entries(PROFILES)) {
    if (!existsSync(p.oauthClientJson)) {
      issues.push({
        profile: name,
        message: `OAuth client JSON missing: ${p.oauthClientJson}`,
        fix: `Download from Google Cloud Console → Clients → your OAuth client → download JSON → save to that path.`,
      });
      continue;
    }
    if (!existsSync(p.credentialsOut)) {
      issues.push({
        profile: name,
        message: `No saved credentials at ${p.credentialsOut}`,
        fix: `npm --workspace backend run auth -- ${name}`,
      });
      continue;
    }
    try {
      const creds = JSON.parse(readFileSync(p.credentialsOut, "utf8"));
      if (!creds.refresh_token) {
        issues.push({
          profile: name,
          message: `credentials.json has no refresh_token (token will expire in ~1h)`,
          fix: `rm ${p.credentialsOut} && npm --workspace backend run auth -- ${name}`,
        });
      }
    } catch (err) {
      issues.push({
        profile: name,
        message: `credentials.json is unreadable: ${(err as Error).message}`,
        fix: `rm ${p.credentialsOut} && npm --workspace backend run auth -- ${name}`,
      });
    }
  }

  if (issues.length === 0) {
    console.log(`[auth-health] ✓ all Google credentials look valid`);
    return;
  }

  console.error(`\n╔═══════════════════════════════════════════════════════════════════════════════╗`);
  console.error(`║  🔑 AUTH HEALTH — ${issues.length} issue(s)`.padEnd(80) + `║`);
  console.error(`╠═══════════════════════════════════════════════════════════════════════════════╣`);
  for (const i of issues) {
    console.error(`║  [${i.profile}]  ${i.message}`.padEnd(80) + `║`);
    console.error(`║    fix: ${i.fix}`.padEnd(80) + `║`);
  }
  console.error(`╚═══════════════════════════════════════════════════════════════════════════════╝\n`);
}

/**
 * Pattern-match a tool-result string for known auth/permission errors.
 * Returns a short label (not a sentence) suitable for logging / HUD.
 */
export function detectAuthError(_toolName: string, resultText: string): string | null {
  const lower = resultText.toLowerCase();
  if (lower.includes("no refresh token")) return "no refresh token";
  if (lower.includes("invalid_grant")) return "invalid_grant (revoked/expired)";
  if (lower.includes("insufficient authentication scopes")) return "missing scopes";
  if (lower.includes("unauthorized_client")) return "unauthorized client";
  if (/\b401\b/.test(lower) && /auth/.test(lower)) return "401 unauthorized";
  if (lower.includes("token has been expired or revoked")) return "token expired/revoked";
  if (lower.startsWith("error:") && lower.includes("refresh")) return "token refresh failed";
  return null;
}

void statSync; // keep import for future use
