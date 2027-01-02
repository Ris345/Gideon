import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Running usage + cost estimate for the backend's life.
 *
 * Prices are hand-entered — bump them in `PRICES` if Anthropic/OpenAI change
 * published rates. All costs in USD. Zero persistence: clears on restart.
 */

// ---- Daily budget: change the default here, or set it in backend/.env ----
const DAILY_LIMIT_USD = Number(process.env.GIDEON_DAILY_LIMIT_USD) || 0.5;
/** Separate cap for OpenAI speech (hearing + talking), which also counts toward the total. */
const SPEECH_LIMIT_USD = Number(process.env.GIDEON_SPEECH_LIMIT_USD) || 0.25;
const WARN_AT = 0.8;
const STORE_PATH = resolve(process.env.GIDEON_USAGE_PATH ?? ".gideon-usage.json");

interface Day { date: string; cost: number; speech: number; warned: boolean }
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; // local midnight

function loadDay(): Day {
  try {
    if (existsSync(STORE_PATH)) {
      const d = JSON.parse(readFileSync(STORE_PATH, "utf8"));
      if (typeof d.date === "string" && Number.isFinite(d.cost)) return { date: d.date, cost: d.cost, speech: Number(d.speech) || 0, warned: !!d.warned };
    }
  } catch (err) { console.warn("[budget] could not read today's total:", (err as Error).message); }
  return { date: dayKey(new Date()), cost: 0, speech: 0, warned: false };
}
let day = loadDay();

function saveDay() {
  try { writeFileSync(STORE_PATH, JSON.stringify(day)); }
  catch (err) { console.warn("[budget] could not save today's total:", (err as Error).message); }
}
function spend(usd: number, speech = false) {
  const today = dayKey(new Date());
  if (day.date !== today) day = { date: today, cost: 0, speech: 0, warned: false };
  day.cost += usd;
  if (speech) day.speech += usd;
  saveDay();
}

export function budget(now = new Date()) {
  const spent = day.date === dayKey(now) ? day.cost : 0;
  return { spent, limit: DAILY_LIMIT_USD, over: spent >= DAILY_LIMIT_USD };
}

export const SPEECH_LIMIT_MESSAGE = "I've reached today's speech limit, Ris. I'll be back tomorrow.";
export function speechBudget(now = new Date()) {
  const spent = day.date === dayKey(now) ? day.speech : 0;
  return { spent, limit: SPEECH_LIMIT_USD, over: spent >= SPEECH_LIMIT_USD };
}

/** A spoken heads-up, returned once per day after passing 80% of the limit. */
export function takeBudgetWarning(): string | null {
  const { spent, limit, over } = budget();
  if (over || day.warned || spent < limit * WARN_AT) return null;
  day.warned = true;
  saveDay();
  return `By the way, Ris, I've used ${Math.round((spent / limit) * 100)} percent of today's budget.`;
}

interface Totals {
  turns: number;
  llm: { inputTokens: number; cachedTokens: number; outputTokens: number; cost: number };
  tts: { chars: number; cost: number };
  stt: { seconds: number; cost: number };
}

const PRICES = {
  // Claude Haiku 4.5 per 1M tokens.
  llmInput:   1.00 / 1_000_000,
  llmOutput:  5.00 / 1_000_000,
  // OpenAI gpt-4o-mini-tts per 1M input characters.
  ttsChar:   15.00 / 1_000_000,
  // Whisper per minute.
  sttMinute:  0.006,
};

const totals: Totals = {
  turns: 0,
  llm: { inputTokens: 0, cachedTokens: 0, outputTokens: 0, cost: 0 },
  tts: { chars: 0, cost: 0 },
  stt: { seconds: 0, cost: 0 },
};

interface LlmUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number } | null;
}

export function recordLlm(model: string, u: LlmUsage) {
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const rate = model.includes("sonnet") ? 3 : 1; // Sonnet is 3x Haiku, in and out
  const cost = rate * (
    (u.input_tokens + write * 1.25 + read * 0.1) * PRICES.llmInput + u.output_tokens * PRICES.llmOutput
  ) + (u.server_tool_use?.web_search_requests ?? 0) * 0.01; // $10 per 1,000 searches
  totals.llm.inputTokens += u.input_tokens + write + read;
  totals.llm.cachedTokens += read;
  totals.llm.outputTokens += u.output_tokens;
  totals.llm.cost += cost;
  spend(cost);
  console.log(`[tokens] ${model}: in ${u.input_tokens} · cache write ${write} · cache read ${read} · out ${u.output_tokens} · $${cost.toFixed(4)}`);
  totals.turns++;
}

export function recordTts(chars: number) {
  totals.tts.chars += chars;
  totals.tts.cost += chars * PRICES.ttsChar;
  spend(chars * PRICES.ttsChar, true);
}

export function recordStt(seconds: number) {
  totals.stt.seconds += seconds;
  totals.stt.cost += (seconds / 60) * PRICES.sttMinute;
  spend((seconds / 60) * PRICES.sttMinute, true);
}

export function snapshot() {
  const total =
    totals.llm.cost + totals.tts.cost + totals.stt.cost;
  return {
    ...totals,
    today: budget(),
    speechToday: speechBudget(),
    totalCost: Number(total.toFixed(5)),
  };
}
