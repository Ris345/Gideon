import type { Request, Response } from "express";
import { toFile } from "openai/uploads";
import { config } from "../config.js";
import { openai } from "../clients/openai.js";

export async function stt(req: Request, res: Response) {
  const file = (req as Request & { file?: Express.Multer.File }).file;
  if (!file) { res.status(400).json({ error: "audio file required (field: audio)" }); return; }
  try {
    const t0 = Date.now();
    const upload = await toFile(file.buffer, file.originalname || "clip.webm", {
      type: file.mimetype || "audio/webm",
    });
    const result = await openai().audio.transcriptions.create({
      model: config.sttModel,
      file: upload,
    });
    res.setHeader("X-STT-Elapsed-Ms", String(Date.now() - t0));
    res.json({ text: result.text ?? "" });
  } catch (err) {
    console.error("[stt]", err);
    res.status(500).json({ error: (err as Error).message });
  }
}
