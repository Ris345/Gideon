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
  claudeModel: "claude-haiku-4-5",
  ttsModel: "gpt-4o-mini-tts",
  ttsVoice: "shimmer",
  sttModel: "whisper-1",
  // In phase 0 we don't need keys yet; later phases will call req() per-route.
  require: req,
};
