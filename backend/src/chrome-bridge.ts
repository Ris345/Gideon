/**
 * Chrome tab bridge: the Chrome extension long-polls GET /api/chrome/next
 * for pending commands, executes them via native chrome.tabs.* APIs, then
 * POSTs the result to /api/chrome/result/:id.
 *
 * This replaces the AppleScript approach, which fails on many setups
 * because macOS's TCC permission model treats every parent process as a
 * separate "sender" — Node spawned by VS Code or npm can't inherit the
 * terminal's grant. Running inside Chrome itself sidesteps that entirely.
 *
 * Request lifecycle:
 *   enqueueCommand({type:"list"}) ─► queue or directly delivered to a
 *                                    waiting long-poller ─► extension runs
 *                                    it ─► POST /result/:id ─► resolve.
 *
 * If no extension is loaded, enqueueCommand times out with a clear message
 * telling the user to load it. We never block the API indefinitely.
 */

import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";

export type ChromeCommand =
  | { type: "list" }
  | { type: "close"; tabId: number }
  | { type: "activate"; windowId: number; tabId: number }
  | { type: "new_tab"; url: string }
  | { type: "group"; tabIds: number[]; windowId?: number; groupId?: number; title?: string; color?: string }
  | { type: "ungroup"; tabIds: number[] }
  | { type: "reload" };

interface Pending {
  id: string;
  command: ChromeCommand;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

const queue: Pending[] = [];
const waitingPollers: Array<(p: Pending | null) => void> = [];
const inflight = new Map<string, Pending>();

const POLL_HOLD_MS = 25_000;      // how long the extension's GET waits
const COMMAND_TIMEOUT_MS = 10_000; // how long we wait for the extension to answer

let lastSeenExtensionAt = 0;
export function extensionAlive(): boolean {
  return Date.now() - lastSeenExtensionAt < 60_000;
}

export function enqueueCommand(command: ChromeCommand): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      if (!inflight.delete(id)) return;
      reject(new Error(
        extensionAlive()
          ? "Chrome extension got the command but never replied within 10s."
          : "Chrome extension not connected. Load `extension/` as an unpacked extension in chrome://extensions and reload.",
      ));
    }, COMMAND_TIMEOUT_MS);

    const p: Pending = {
      id,
      command,
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    };
    inflight.set(id, p);

    const poller = waitingPollers.shift();
    if (poller) poller(p);
    else queue.push(p);
  });
}

export function nextCommandHandler(req: Request, res: Response) {
  lastSeenExtensionAt = Date.now();

  const existing = queue.shift();
  if (existing) {
    res.json({ id: existing.id, command: existing.command });
    return;
  }

  // Long-poll: hold the connection until either a command arrives or we
  // time out at ~25s (under Chrome's default fetch timeout). On timeout
  // we 204 and the extension reconnects.
  let timer: NodeJS.Timeout | null = null;
  const deliver = (p: Pending | null) => {
    if (timer) clearTimeout(timer);
    if (!p) { res.status(204).end(); return; }
    res.json({ id: p.id, command: p.command });
  };
  waitingPollers.push(deliver);
  timer = setTimeout(() => {
    const i = waitingPollers.indexOf(deliver);
    if (i >= 0) waitingPollers.splice(i, 1);
    res.status(204).end();
  }, POLL_HOLD_MS);
  req.on("close", () => {
    if (timer) clearTimeout(timer);
    const i = waitingPollers.indexOf(deliver);
    if (i >= 0) waitingPollers.splice(i, 1);
  });
}

export function resultHandler(req: Request, res: Response) {
  const id = String(req.params.id ?? "");
  const p = inflight.get(id);
  if (!p) { res.status(404).json({ error: "unknown command id" }); return; }
  inflight.delete(id);
  const body = req.body as { result?: unknown; error?: string } | undefined;
  if (body?.error) p.reject(new Error(body.error));
  else p.resolve(body?.result);
  res.json({ ok: true });
}
