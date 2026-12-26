import type { Request, Response } from "express";
import { config } from "../config.js";
import { anthropic } from "../clients/anthropic.js";
import { SYSTEM_PROMPT } from "../persona.js";

export async function chat(req: Request, res: Response) {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) { res.status(400).json({ error: "text required" }); return; }
  if (text.length > 2000) { res.status(400).json({ error: "text too long" }); return; }
  try {
    const t0 = Date.now();
    const msg = await anthropic().messages.create({
      model: config.claudeModel,
      max_tokens: 160,
      system: SYSTEM_PROMPT,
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
