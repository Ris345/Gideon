import type { Request, Response } from "express";
import { toFile } from "openai/uploads";
import { config } from "../config.js";
import { openai } from "../clients/openai.js";
import { recordStt, SPEECH_LIMIT_MESSAGE, speechBudget } from "../usage.js";

export async function stt(req: Request, res: Response) {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) { res.status(400).json({ error: "audio file required (field: audio)" }); return; }
  // No transcription means no voice turns, so this stops speech spending as a whole.
  if (speechBudget().over) { res.status(429).json({ error: SPEECH_LIMIT_MESSAGE }); return; }
  // Guard against super-short / empty clips that Whisper can't decode.
  if (file.buffer.length < 2000) {
    res.setHeader("X-STT-Skipped", "too-short");
    res.json({ text: "" });
    return;
  }
  try {
    const t0 = Date.now();
    const upload = await toFile(file.buffer, file.originalname || "clip.webm", {
      type: file.mimetype || "audio/webm",
    });
    const result = await openai().audio.transcriptions.create({
      model: config.sttModel,
      file: upload,
      response_format: "verbose_json",
    }) as { text?: string; duration?: number; segments?: Array<{ no_speech_prob: number }> };
    if (typeof result.duration === "number") recordStt(result.duration);
    res.setHeader("X-STT-Elapsed-Ms", String(Date.now() - t0));
    // Whisper invents phrases ("Thank you.") for noise; drop clips it doubts.
    const segments = result.segments ?? [];
    const noise = segments.length > 0 && segments.every((s) => s.no_speech_prob > 0.6);
    res.json({ text: noise ? "" : result.text ?? "" });
  } catch (err) {
    const msg = (err as Error).message ?? "";
    // Whisper rejecting undecodable audio isn't a server crash — treat as silence.
    if (/could not be decoded|format is not supported/i.test(msg)) {
      console.warn("[stt] undecodable audio, treating as silence");
      res.json({ text: "" });
      return;
    }
    console.error("[stt]", err);
    res.status(500).json({ error: msg });
  }
}
