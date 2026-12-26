/**
 * Per-turn request context exposed to tools.
 *
 * Single-user prototype: a module-scoped object overwritten at the start of
 * every /api/converse call. If this ever becomes multi-user, replace with
 * AsyncLocalStorage keyed per request.
 */

export interface UserContext {
  location: { lat: number; lng: number } | null;
}

let current: UserContext = { location: null };

export function setUserContext(ctx: UserContext) {
  current = ctx;
}

export function getUserContext(): UserContext {
  return current;
}
