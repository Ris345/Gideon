/**
 * In-memory conversation history for Gideon.
 *
 * Single-user prototype: one global rolling window. Clears on backend restart.
 * The window caps at MAX_TURNS user/assistant pairs so token cost stays bounded
 * over long chats — the oldest turns drop off the front.
 */

export type Role = "user" | "assistant";
export interface Turn { role: Role; content: string }

const MAX_TURNS = 20;           // user/assistant pairs
const MAX_CHARS_PER_TURN = 4000;

const history: Turn[] = [];

export function appendTurn(role: Role, content: string) {
  const trimmed = content.slice(0, MAX_CHARS_PER_TURN).trim();
  if (!trimmed) return;
  history.push({ role, content: trimmed });
  while (history.length > MAX_TURNS * 2) history.shift();
}

export function getHistory(): Turn[] {
  return history.slice();
}

export function reset() {
  history.length = 0;
}

export function size() {
  return history.length;
}
