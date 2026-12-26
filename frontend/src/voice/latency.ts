export interface TurnTimings {
  capture?: number;
  stt?: number;
  llm?: number;
  tts_ttfb?: number;
  total?: number;
}

export function logTurn(label: string, t: TurnTimings) {
  const row: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) {
    if (typeof v === "number") row[k] = `${v.toFixed(0)} ms`;
  }
  console.log(`[latency] ${label}`);
  console.table(row);
}
