import type { Request, Response } from "express";
import { config } from "../config.js";
import { openai } from "../clients/openai.js";
import { recordTts, SPEECH_LIMIT_MESSAGE, speechBudget } from "../usage.js";
import { forSpeech } from "../tts.js";

export async function tts(req: Request, res: Response) {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) {
    res.status(400).json({ error: "text required" });
    return;
  }
  if (text.length > 1000) {
    res.status(400).json({ error: "text too long (>1000)" });
    return;
  }
  if (speechBudget().over) { res.status(429).json({ error: SPEECH_LIMIT_MESSAGE }); return; }
  try {
    const t0 = Date.now();
    const mp3 = await openai().audio.speech.create({
      model: config.ttsModel,
      voice: config.ttsVoice as "alloy",
      input: forSpeech(text),
      response_format: "mp3",
      instructions: config.ttsInstructions,
    });
    recordTts(text.length);
    const buffer = Buffer.from(await mp3.arrayBuffer());
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-TTS-Elapsed-Ms", String(Date.now() - t0));
    res.send(buffer);
  } catch (err) {
    console.error("[tts]", err);
    res.status(500).json({ error: (err as Error).message });
  }
}
