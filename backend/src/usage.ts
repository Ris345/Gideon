/**
 * Running usage + cost estimate for the backend's life.
 *
 * Prices are hand-entered — bump them in `PRICES` if Anthropic/OpenAI change
 * published rates. All costs in USD. Zero persistence: clears on restart.
 */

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
}

export function recordLlm(model: string, u: LlmUsage) {
  const read = u.cache_read_input_tokens ?? 0;
  const write = u.cache_creation_input_tokens ?? 0;
  const rate = model.includes("sonnet") ? 3 : 1; // Sonnet is 3x Haiku, in and out
  const cost = rate * (
    (u.input_tokens + write * 1.25 + read * 0.1) * PRICES.llmInput + u.output_tokens * PRICES.llmOutput
  );
  totals.llm.inputTokens += u.input_tokens + write + read;
  totals.llm.cachedTokens += read;
  totals.llm.outputTokens += u.output_tokens;
  totals.llm.cost += cost;
  console.log(`[tokens] ${model}: in ${u.input_tokens} · cache write ${write} · cache read ${read} · out ${u.output_tokens} · $${cost.toFixed(4)}`);
  totals.turns++;
}

export function recordTts(chars: number) {
  totals.tts.chars += chars;
  totals.tts.cost += chars * PRICES.ttsChar;
}

export function recordStt(seconds: number) {
  totals.stt.seconds += seconds;
  totals.stt.cost += (seconds / 60) * PRICES.sttMinute;
}

export function snapshot() {
  const total =
    totals.llm.cost + totals.tts.cost + totals.stt.cost;
  return {
    ...totals,
    totalCost: Number(total.toFixed(5)),
  };
}
