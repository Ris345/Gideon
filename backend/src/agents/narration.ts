/**
 * Per-turn narrator channel. converse.ts registers its sentence-emit function
 * here at the start of a turn so sub-agents can push status updates into the
 * same TTS frame stream the user is already listening to. Throttled so a chatty
 * sub-agent doesn't bury Gideon's actual reply in status chatter.
 */

type Narrator = (sentence: string) => Promise<void>;

const MIN_INTERVAL_MS = 4000;

let current: Narrator | null = null;
let lastAt = 0;

export function setNarrator(n: Narrator | null): void {
  current = n;
  lastAt = 0;
}

export async function narrate(sentence: string): Promise<void> {
  if (!current) return;
  const now = Date.now();
  if (now - lastAt < MIN_INTERVAL_MS) return;
  lastAt = now;
  try {
    await current(sentence);
  } catch (err) {
    console.warn("[narration] emit failed:", (err as Error).message);
  }
}

export async function narrateForced(sentence: string): Promise<void> {
  if (!current) return;
  lastAt = Date.now();
  try {
    await current(sentence);
  } catch (err) {
    console.warn("[narration] forced emit failed:", (err as Error).message);
  }
}
