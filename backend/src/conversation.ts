/**
 * Conversation history for Gideon.
 *
 * Persisted to disk as JSON so it survives backend restarts (critical during
 * `tsx watch` dev, when every source edit reloads the process).
 * Single-user prototype: one global rolling window.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type Role = "user" | "assistant";
export interface Turn { role: Role; content: string }

const MAX_TURNS = 10;           // user/assistant pairs
const KEEP_TURNS = 6;             // pairs kept when the cap is hit
const MAX_CHARS_PER_TURN = 4000;
const STORE_PATH = resolve(process.cwd(), ".gideon-history.json");

function load(): Turn[] {
  if (!existsSync(STORE_PATH)) return [];
  try {
    const raw = JSON.parse(readFileSync(STORE_PATH, "utf8"));
    return Array.isArray(raw) ? raw.filter(isTurn) : [];
  } catch { return []; }
}
function isTurn(x: unknown): x is Turn {
  return !!x && typeof x === "object" && (x as Turn).role !== undefined && typeof (x as Turn).content === "string";
}
function persist() {
  try { writeFileSync(STORE_PATH, JSON.stringify(history, null, 2)); }
  catch (err) { console.warn("[conversation] persist failed:", err); }
}

const history: Turn[] = load();
console.log(`[conversation] loaded ${history.length} turns from ${STORE_PATH}`);

export function appendTurn(role: Role, content: string) {
  const trimmed = content.slice(0, MAX_CHARS_PER_TURN).trim();
  if (!trimmed) return;
  history.push({ role, content: trimmed });
  // Trim several turns at once: dropping one per turn would change the start of
  // the history every time and defeat prompt caching.
  if (history.length > MAX_TURNS * 2) history.splice(0, history.length - KEEP_TURNS * 2 - 1);
  persist();
}

export function getHistory(): Turn[] {
  return history.slice();
}

export function reset() {
  history.length = 0;
  persist();
}

export function size() {
  return history.length;
}
