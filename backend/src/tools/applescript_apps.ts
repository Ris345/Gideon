/**
 * Per-app AppleScript wrappers. One tool per verb, not a generic "run any
 * AppleScript" surface, so each call does a predictable, auditable thing.
 *
 * Covered apps (read + benign write only — no delete):
 *   - Music (play/pause/next/previous/now_playing)
 *   - Finder (reveal a path)
 *   - Safari (open URL, list tabs)
 *   - Mail (count unread)
 */

import type { LocalToolSpec } from "./index.js";
import { osa, toolOk, toolErr } from "./mac_helper.js";

/* ───────────────── Music ───────────────── */

export const MUSIC_PLAY_SPEC: LocalToolSpec = {
  name: "music_play",
  description: "Resume playback in Apple Music (does not pick a track — uses whatever is cued).",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function musicPlay(): Promise<string> {
  try { await osa(`tell application "Music" to play`); return toolOk({ playing: true }); }
  catch (err) { return toolErr((err as Error).message); }
}

export const MUSIC_PAUSE_SPEC: LocalToolSpec = {
  name: "music_pause",
  description: "Pause playback in Apple Music.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function musicPause(): Promise<string> {
  try { await osa(`tell application "Music" to pause`); return toolOk({ playing: false }); }
  catch (err) { return toolErr((err as Error).message); }
}

export const MUSIC_NEXT_SPEC: LocalToolSpec = {
  name: "music_next",
  description: "Skip to the next track in Apple Music.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function musicNext(): Promise<string> {
  try { await osa(`tell application "Music" to next track`); return toolOk({ skipped: "next" }); }
  catch (err) { return toolErr((err as Error).message); }
}

export const MUSIC_PREVIOUS_SPEC: LocalToolSpec = {
  name: "music_previous",
  description: "Go back to the previous track in Apple Music.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function musicPrevious(): Promise<string> {
  try { await osa(`tell application "Music" to previous track`); return toolOk({ skipped: "previous" }); }
  catch (err) { return toolErr((err as Error).message); }
}

export const MUSIC_NOW_PLAYING_SPEC: LocalToolSpec = {
  name: "music_now_playing",
  description: "Report the currently playing track in Apple Music: name, artist, album, state.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function musicNowPlaying(): Promise<string> {
  const script = `
    tell application "Music"
      if not (exists current track) then return "idle|||"
      set n to name of current track
      set a to artist of current track
      set al to album of current track
      set s to player state as string
      return n & "|" & a & "|" & al & "|" & s
    end tell`;
  try {
    const out = await osa(script);
    const [name, artist, album, state] = out.split("|");
    if (state === undefined) return toolOk({ state: "idle" });
    return toolOk({ name, artist, album, state });
  } catch (err) { return toolErr((err as Error).message); }
}

/* ───────────────── Finder ───────────────── */

export const FINDER_REVEAL_SPEC: LocalToolSpec = {
  name: "finder_reveal",
  description: "Open Finder with the given file or folder selected. Read-only — nothing is created, moved, or deleted.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string", description: "Absolute path, or ~/... which will be expanded." } },
    required: ["path"],
  },
};
export async function finderReveal(input: Record<string, unknown>): Promise<string> {
  const p = String(input.path ?? "").trim();
  if (!p) return toolErr("path required");
  const expanded = p.startsWith("~") ? `${process.env.HOME}${p.slice(1)}` : p;
  try {
    await osa(`tell application "Finder" to reveal POSIX file ${JSON.stringify(expanded)}
tell application "Finder" to activate`);
    return toolOk({ revealed: expanded });
  } catch (err) { return toolErr((err as Error).message); }
}

/* ───────────────── Safari ───────────────── */

export const SAFARI_OPEN_URL_SPEC: LocalToolSpec = {
  name: "safari_open_url",
  description: "Open a URL in Safari (not Chrome). Use chrome_new_tab for Ris's primary browser; this is for the handful of flows that need Safari specifically (iCloud web apps, continuity).",
  input_schema: {
    type: "object",
    properties: { url: { type: "string" } },
    required: ["url"],
  },
};
export async function safariOpenUrl(input: Record<string, unknown>): Promise<string> {
  const url = String(input.url ?? "").trim();
  if (!/^https?:\/\//i.test(url)) return toolErr("url must start with http:// or https://");
  try {
    await osa(`tell application "Safari"
      activate
      if (count of windows) = 0 then
        make new document with properties {URL: ${JSON.stringify(url)}}
      else
        tell window 1 to set current tab to (make new tab with properties {URL: ${JSON.stringify(url)}})
      end if
    end tell`);
    return toolOk({ opened: url });
  } catch (err) { return toolErr((err as Error).message); }
}

export const SAFARI_LIST_TABS_SPEC: LocalToolSpec = {
  name: "safari_list_tabs",
  description: "List all Safari tabs across all windows: title + URL.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function safariListTabs(): Promise<string> {
  const script = `
    set out to ""
    tell application "Safari"
      repeat with w in windows
        repeat with t in tabs of w
          set out to out & (name of t) & "	" & (URL of t) & linefeed
        end repeat
      end repeat
    end tell
    return out`;
  try {
    const raw = await osa(script);
    const tabs = raw
      .split("\n")
      .map((line) => line.split("\t"))
      .filter((parts) => parts.length === 2 && parts[1])
      .map(([title, url]) => ({ title: title.trim(), url: url.trim() }));
    return toolOk({ tabs });
  } catch (err) { return toolErr((err as Error).message); }
}

/* ───────────────── Mail ───────────────── */

export const MAIL_COUNT_UNREAD_SPEC: LocalToolSpec = {
  name: "mail_count_unread",
  description: "Count unread messages in the macOS Mail.app inbox. Fast local check; does not query Gmail.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function mailCountUnread(): Promise<string> {
  try {
    const out = await osa(`tell application "Mail" to get unread count of inbox`);
    return toolOk({ unread: Number(out.trim()) });
  } catch (err) { return toolErr((err as Error).message); }
}
