import type { Request, Response } from "express";
import { config } from "../config.js";
import { anthropic } from "../clients/anthropic.js";

const SYSTEM =
  "You are Gideon, a glowing holographic head. Reply in 1-2 short, conversational sentences. " +
  "No lists, no markdown, no stage directions.";

export async function chat(req: Request, res: Response) {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) { res.status(400).json({ error: "text required" }); return; }
  if (text.length > 2000) { res.status(400).json({ error: "text too long" }); return; }
  try {
    const t0 = Date.now();
    const msg = await anthropic().messages.create({
      model: config.claudeModel,
      max_tokens: 160,
      system: SYSTEM,
      messages: [{ role: "user", content: text }],
    });
    const reply = msg.content
      .filter((b) => b.type === "text")
      .map((b) => (b as { text: string }).text)
      .join(" ")
      .trim();
    res.setHeader("X-LLM-Elapsed-Ms", String(Date.now() - t0));
    res.json({ reply });
  } catch (err) {
    console.error("[chat]", err);
    res.status(500).json({ error: (err as Error).message });
  }
}
