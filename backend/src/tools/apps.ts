/**
 * macOS app control: open, focus, list running, quit.
 *
 * All operations are reversible — quit may lose unsaved work in a running app
 * so we surface what's running first and let Ris confirm by voice before a
 * close. There is NO delete, NO force-kill, NO trashing.
 */

import type { LocalToolSpec } from "./index.js";
import { osa, run, toolOk, toolErr } from "./mac_helper.js";

export const OPEN_APP_SPEC: LocalToolSpec = {
  name: "open_app",
  description:
    "Launch a Mac application by display name (e.g. 'Music', 'Safari', 'Slack'). Idempotent — if already running, it activates. Use for 'open Music', 'launch Slack'.",
  input_schema: {
    type: "object",
    properties: { name: { type: "string", description: "App display name as shown in Applications." } },
    required: ["name"],
  },
};
export async function openApp(input: Record<string, unknown>): Promise<string> {
  const name = String(input.name ?? "").trim();
  if (!name) return toolErr("name required");
  try {
    await run("open", ["-a", name]);
    return toolOk({ opened: name });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const FOCUS_APP_SPEC: LocalToolSpec = {
  name: "focus_app",
  description:
    "Bring an already-running Mac app to the foreground (equivalent to cmd-tab to it). If the app isn't running, prefer open_app.",
  input_schema: {
    type: "object",
    properties: { name: { type: "string" } },
    required: ["name"],
  },
};
export async function focusApp(input: Record<string, unknown>): Promise<string> {
  const name = String(input.name ?? "").trim();
  if (!name) return toolErr("name required");
  try {
    await osa(`tell application ${JSON.stringify(name)} to activate`);
    return toolOk({ focused: name });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const LIST_RUNNING_APPS_SPEC: LocalToolSpec = {
  name: "list_running_apps",
  description:
    "List foreground apps currently running on the Mac (user-visible processes with a dock icon / menu bar). Useful before focus_app or quit_app.",
  input_schema: { type: "object", properties: {}, required: [] },
};
export async function listRunningApps(): Promise<string> {
  try {
    const out = await osa(
      `tell application "System Events" to get name of (every process whose background only is false)`,
    );
    const apps = out.split(",").map((s) => s.trim()).filter(Boolean);
    return toolOk({ apps });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

export const QUIT_APP_SPEC: LocalToolSpec = {
  name: "quit_app",
  description:
    "Quit a running Mac app gracefully (same as cmd-Q). The app decides whether to prompt about unsaved work. This is NOT a force-kill. Never use this on Finder, Dock, or system processes.",
  input_schema: {
    type: "object",
    properties: { name: { type: "string" } },
    required: ["name"],
  },
};
export async function quitApp(input: Record<string, unknown>): Promise<string> {
  const name = String(input.name ?? "").trim();
  if (!name) return toolErr("name required");
  const protectedApps = new Set(["Finder", "Dock", "SystemUIServer", "WindowServer", "loginwindow"]);
  if (protectedApps.has(name)) return toolErr(`Refusing to quit protected system process: ${name}`);
  try {
    await osa(`tell application ${JSON.stringify(name)} to quit`);
    return toolOk({ quit: name });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}
