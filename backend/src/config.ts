import "dotenv/config";

function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing env ${name} (check backend/.env)`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 8787),
  openaiKey: process.env.OPENAI_API_KEY ?? "",
  anthropicKey: process.env.ANTHROPIC_API_KEY ?? "",
  replicateToken: process.env.REPLICATE_API_TOKEN ?? "",
  claudeModel: "claude-haiku-4-5",
  // TTS provider: "openai" (default, low latency) or "chatterbox" (Replicate,
  // warmer voice, ~2-4s per sentence of synthesis time). Flip via
  // TTS_PROVIDER in backend/.env.
  ttsProvider: (process.env.TTS_PROVIDER ?? "openai") as "openai" | "chatterbox",
  ttsModel: "gpt-4o-mini-tts",
  ttsVoice: "nova",
  ttsInstructions:
    "Warm, calm, and composed. Speak with a slight, knowing smile — intimate but never breathy. " +
    "Measured pace, gentle inflection, dry wit on observations. You are an AI from the future, " +
    "speaking with a user in the past. Never rushed. Never saccharine. Think before each phrase.",
  sttModel: "whisper-1",
  // Chatterbox voice-clone reference. Point at an http(s):// URL of a 3-10s
  // WAV sample of the voice you want Gideon to inherit (your own, an actor's
  // read, anything). Optional — without it, Chatterbox uses a default voice.
  chatterboxReferenceUrl: process.env.CHATTERBOX_REFERENCE_URL ?? "",
  // Pinned Replicate model version for reproducibility. Update periodically.
  chatterboxModelVersion:
    process.env.CHATTERBOX_MODEL_VERSION ??
    "resemble-ai/chatterbox",
  // In phase 0 we don't need keys yet; later phases will call req() per-route.
  require: req,
};
