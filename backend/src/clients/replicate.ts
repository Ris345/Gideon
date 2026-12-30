/**
 * Thin Replicate client — we only need prediction create + poll + fetch.
 * Not worth the dep weight of `replicate` npm package for one endpoint.
 */
import { config } from "../config.js";

interface Prediction {
  id: string;
  status: "starting" | "processing" | "succeeded" | "failed" | "canceled";
  output?: unknown;
  error?: string | null;
  logs?: string;
}

const BASE = "https://api.replicate.com/v1";

function authHeader(): Record<string, string> {
  if (!config.replicateToken) {
    throw new Error("REPLICATE_API_TOKEN is not set in backend/.env");
  }
  return { Authorization: `Bearer ${config.replicateToken}` };
}

async function createPrediction(input: Record<string, unknown>): Promise<Prediction> {
  // "models/<owner>/<name>/predictions" accepts the latest version of a
  // model implicitly, so we don't have to pin a hash. Trades reproducibility
  // for ergonomics; override via CHATTERBOX_MODEL_VERSION if you need a pin.
  const modelRef = config.chatterboxModelVersion;
  const url = modelRef.includes("/")
    ? `${BASE}/models/${modelRef}/predictions`
    : `${BASE}/predictions`;
  const body = modelRef.includes("/")
    ? { input }
    : { version: modelRef, input };
  const res = await fetch(url, {
    method: "POST",
    headers: { ...authHeader(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`replicate create failed ${res.status}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as Prediction;
}

async function waitForPrediction(id: string, timeoutMs = 60_000): Promise<Prediction> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${BASE}/predictions/${id}`, { headers: authHeader() });
    if (!res.ok) throw new Error(`replicate poll failed ${res.status}`);
    const p = (await res.json()) as Prediction;
    if (p.status === "succeeded" || p.status === "failed" || p.status === "canceled") {
      return p;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`replicate prediction ${id} timed out after ${timeoutMs}ms`);
}

/**
 * Synthesize text to speech via Chatterbox on Replicate and return an MP3
 * (or WAV, re-encoded) buffer. We request WAV from the model since
 * Chatterbox outputs WAV; converting to MP3 server-side keeps the
 * frontend's existing decodeAudioData path unchanged (it decodes both).
 */
export async function chatterboxSynthesize(text: string): Promise<Buffer> {
  const input: Record<string, unknown> = { prompt: text };
  if (config.chatterboxReferenceUrl) {
    input.audio_prompt_path = config.chatterboxReferenceUrl;
  }
  const prediction = await createPrediction(input);
  const final = await waitForPrediction(prediction.id);
  if (final.status !== "succeeded" || !final.output) {
    throw new Error(`chatterbox synthesis failed: ${final.error || final.status}`);
  }
  // Chatterbox output is typically a single URL string or an array.
  const outputUrl: string = Array.isArray(final.output)
    ? String(final.output[0])
    : String(final.output);
  if (!/^https?:\/\//.test(outputUrl)) {
    throw new Error(`chatterbox output not a URL: ${outputUrl.slice(0, 100)}`);
  }
  const audioRes = await fetch(outputUrl);
  if (!audioRes.ok) throw new Error(`chatterbox fetch audio ${audioRes.status}`);
  const arr = await audioRes.arrayBuffer();
  return Buffer.from(arr);
}
