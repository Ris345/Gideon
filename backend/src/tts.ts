/**
 * Provider-agnostic TTS wrapper. Dispatches to OpenAI's streaming TTS by
 * default; flip `TTS_PROVIDER=chatterbox` in backend/.env to route through
 * Replicate-hosted Chatterbox for warmer voice at the cost of ~2-4s/sentence
 * synthesis latency.
 *
 * Both providers return the audio as a Buffer so the per-sentence
 * length-prefixed framing in routes/converse.ts stays unchanged.
 */
import { config } from "./config.js";
import { openai } from "./clients/openai.js";
import { chatterboxSynthesize } from "./clients/replicate.js";

/** Respell words the voice gets wrong. Affects audio only, never stored text. */
export function forSpeech(text: string): string {
  return text.replace(/\bRis\b/gi, "Riss"); // otherwise read as "Riz"
}

export async function synthesizeSentence(sentence: string): Promise<Buffer> {
  const text = forSpeech(sentence);
  if (config.ttsProvider === "chatterbox") {
    try {
      return await chatterboxSynthesize(text);
    } catch (err) {
      console.error(`[tts] chatterbox failed, falling back to openai:`, (err as Error).message);
      // Graceful degradation — one bad Replicate call shouldn't kill the turn.
    }
  }
  const mp3Res = await openai().audio.speech.create({
    model: config.ttsModel,
    voice: config.ttsVoice as never,
    input: text,
    response_format: "mp3",
    instructions: config.ttsInstructions,
  } as never);
  const arr = await mp3Res.arrayBuffer();
  return Buffer.from(arr);
}
