/**
 * macOS system controls: volume, mute, clipboard, notifications, screenshot.
 * All non-destructive. Screenshots go to clipboard (not disk) to honor the
 * read-only filesystem policy.
 */

import type { LocalToolSpec } from "./index.js";
import { osa, run, toolOk, toolErr } from "./mac_helper.js";

export const GET_VOLUME_SPEC: LocalToolSpec = {
  name: "get_volume",
  description: "Return current output volume (0-100) and mute state of the Mac.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function getVolume(): Promise<string> {
  try {
    const out = await osa(`output volume of (get volume settings) & "|" & output muted of (get volume settings)`);
    const [vol, muted] = out.split("|");
    return toolOk({ volume: Number(vol.trim()), muted: /true/i.test(muted ?? "") });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const SET_VOLUME_SPEC: LocalToolSpec = {
  name: "set_volume",
  description: "Set Mac output volume. Value must be an integer 0-100.",
  input_schema: {
    type: "object",
    properties: { level: { type: "integer", minimum: 0, maximum: 100 } },
    required: ["level"],
  },
};
export async function setVolume(input: Record<string, unknown>): Promise<string> {
  const level = Math.round(Number(input.level ?? -1));
  if (!Number.isFinite(level) || level < 0 || level > 100) return toolErr("level must be 0-100");
  try {
    await osa(`set volume output volume ${level}`);
    return toolOk({ volume: level });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const SET_MUTE_SPEC: LocalToolSpec = {
  name: "set_mute",
  description: "Mute or unmute the Mac's output.",
  input_schema: {
    type: "object",
    properties: { muted: { type: "boolean" } },
    required: ["muted"],
  },
};
export async function setMute(input: Record<string, unknown>): Promise<string> {
  const muted = Boolean(input.muted);
  try {
    await osa(`set volume output muted ${muted}`);
    return toolOk({ muted });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const GET_CLIPBOARD_SPEC: LocalToolSpec = {
  name: "get_clipboard",
  description: "Return the current text contents of the Mac clipboard. Non-text clipboard contents return an empty string.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function getClipboard(): Promise<string> {
  try {
    const out = await run("pbpaste", []);
    return toolOk({ text: out });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const SET_CLIPBOARD_SPEC: LocalToolSpec = {
  name: "set_clipboard",
  description: "Replace the Mac clipboard with the given text. Previous clipboard contents are lost.",
  input_schema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
};
export async function setClipboard(input: Record<string, unknown>): Promise<string> {
  const text = String(input.text ?? "");
  try {
    await run("pbcopy", [], { stdin: text });
    return toolOk({ bytes: Buffer.byteLength(text) });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const NOTIFY_SPEC: LocalToolSpec = {
  name: "notify",
  description:
    "Post a macOS Notification Center banner. Use for passive alerts ('your build finished', 'reminder: standup in 5'). Do not use for things you'd normally say out loud.",
  input_schema: {
    type: "object",
    properties: {
      title: { type: "string" },
      message: { type: "string" },
      subtitle: { type: "string" },
    },
    required: ["title", "message"],
  },
};
export async function notify(input: Record<string, unknown>): Promise<string> {
  const title = String(input.title ?? "").slice(0, 120);
  const message = String(input.message ?? "").slice(0, 400);
  const subtitle = typeof input.subtitle === "string" ? input.subtitle.slice(0, 120) : "";
  if (!title || !message) return toolErr("title and message required");
  try {
    const script = subtitle
      ? `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)} subtitle ${JSON.stringify(subtitle)}`
      : `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`;
    await osa(script);
    return toolOk({ posted: true });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const SCREENSHOT_TO_CLIPBOARD_SPEC: LocalToolSpec = {
  name: "screenshot_to_clipboard",
  description:
    "Capture the current screen (all displays) to the Mac clipboard as a PNG. Does not touch the filesystem. Returns nothing but the fact of success — the user can paste the image somewhere.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function screenshotToClipboard(): Promise<string> {
  try {
    await run("screencapture", ["-c", "-x"]);
    return toolOk({ captured: true });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}
