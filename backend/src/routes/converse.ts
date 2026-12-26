import type { Request, Response } from "express";
import { config } from "../config.js";
import { anthropic } from "../clients/anthropic.js";
import { openai } from "../clients/openai.js";
import { appendTurn, getHistory } from "../conversation.js";
import { recordLlm, recordTts } from "../usage.js";
import { SYSTEM_PROMPT } from "../persona.js";

/**
 * POST /api/converse { text }
 *
 * Streams Claude's reply sentence-by-sentence, TTS'ing each sentence as it
 * completes and shipping the MP3 back on a length-prefixed binary stream so
 * the browser can start playback before the LLM has finished generating.
 *
 * Wire format: repeated { uint32 BE length, length bytes mp3 } frames,
 *              terminated by a zero-length frame.
 */
export async function converse(req: Request, res: Response) {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) { res.status(400).json({ error: "text required" }); return; }

  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "no-store");
  res.flushHeaders?.();

  async function emit(sentence: string) {
    const mp3 = await openai().audio.speech.create({
      model: config.ttsModel,
      voice: config.ttsVoice as "alloy",
      input: sentence,
      response_format: "mp3",
    });
    const buf = Buffer.from(await mp3.arrayBuffer());
    const len = Buffer.alloc(4);
    len.writeUInt32BE(buf.length, 0);
    res.write(len);
    res.write(buf);
    recordTts(sentence.length);
  }

  const ends = Buffer.alloc(4);
  ends.writeUInt32BE(0, 0);

  try {
    // Append the user's turn before calling Claude so the model sees it
    // in the history on this very call (as the last entry).
    appendTurn("user", text);

    const stream = anthropic().messages.stream({
      model: config.claudeModel,
      max_tokens: 120,
      system: SYSTEM_PROMPT,
      messages: getHistory(),
    });

    let buf = "";
    let fullReply = "";
    stream.on("text", (delta: string) => {
      buf += delta;
      fullReply += delta;
    });

    // Drive sentence emission on a short interval so we don't wait for a full
    // stream event to flush between sentences.
    const pending: Promise<void>[] = [];
    const flushSentence = () => {
      // Minimum 15 chars before splitting, so we don't speak "Hi." alone.
      const m = buf.match(/^(.{15,}?[.!?])(\s+|$)/s);
      if (!m) return false;
      const sentence = m[1].trim();
      buf = buf.slice(m[0].length);
      pending.push(emit(sentence));
      return true;
    };

    await new Promise<void>((resolve, reject) => {
      stream.on("text", () => { while (flushSentence()) {} });
      stream.on("end", resolve);
      stream.on("error", reject);
    });

    // Tail sentence (no trailing punctuation or whitespace).
    const tail = buf.trim();
    if (tail) pending.push(emit(tail));

    await Promise.all(pending);
    // Persist the assistant's turn so the next request has it in context.
    appendTurn("assistant", fullReply);

    // Record token usage from Claude's final message.
    try {
      const finalMsg = await stream.finalMessage();
      if (finalMsg?.usage) {
        recordLlm(finalMsg.usage.input_tokens, finalMsg.usage.output_tokens);
      }
    } catch {}

    res.write(ends);
    res.end();
  } catch (err) {
    console.error("[converse]", err);
    // If we already started streaming, just end; can't send a JSON error.
    if (!res.headersSent) res.status(500).json({ error: (err as Error).message });
    else res.end();
  }
}
