import type { Request, Response } from "express";
import { config } from "../config.js";
import { anthropic } from "../clients/anthropic.js";
import { synthesizeSentence } from "../tts.js";
import { appendTurn, getHistory } from "../conversation.js";
import { buildTurnMessages, cachedMessages, cachedSystem } from "../promptCache.js";
import { budget, recordLlm, recordTts, takeBudgetWarning } from "../usage.js";
import { instantReply } from "../instant.js";
import { SYSTEM_PROMPT } from "../persona.js";
import { getAllTools, runTool } from "../tools/index.js";
import { setUserContext } from "../context.js";
import { classifyTool, safetyGate, safetyHoldMessage } from "../safety.js";
import { detectAuthError } from "../auth/health.js";
import { beginExchange, completeExchange, feedbackPrompt } from "../feedback.js";
import { isLookTool, splitCapture } from "../tools/screen.js";
import { chooseStrategy } from "../strategy.js";
import { setNarrator } from "../agents/narration.js";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";

// Heuristic: does a tool_result string look like a failure? Covers the common
// shapes without needing each tool to adopt a uniform error format.
function looksLikeFailure(content: string): boolean {
  const head = content.slice(0, 400).toLowerCase();
  if (/^safety_hold/i.test(content)) return true;
  if (/"error"\s*:/.test(head)) return true;
  if (/^refused:/i.test(content)) return true;
  if (/\b(not authorized|permission denied|forbidden|unauthorized)\b/.test(head)) return true;
  return false;
}

/**
 * POST /api/converse { text, image?, location?, turnId? }
 *
 * Runs the full agentic loop (Claude → tools → Claude → ...) while streaming
 * TTS sentence-by-sentence back to the browser as length-prefixed MP3 frames.
 *
 * Wire format: repeated { uint32 BE length, length bytes mp3 } frames,
 *              terminated by a zero-length frame.
 */
export async function converse(req: Request, res: Response) {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const image = typeof req.body?.image === "string" ? req.body.image : "";
  const loc = req.body?.location;
  // Client-generated ID so a later thumbs up/down lands on the right reply.
  const turnId = typeof req.body?.turnId === "string" ? req.body.turnId.slice(0, 64) : "";
  const userLocation = (loc && typeof loc.lat === "number" && typeof loc.lng === "number")
    ? { lat: loc.lat as number, lng: loc.lng as number }
    : null;
  if (!text) { res.status(400).json({ error: "text required" }); return; }

  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "no-store");
  const strategy = chooseStrategy(text);
  const instant = await instantReply(text, runTool);
  res.setHeader("X-Gideon-Method", instant ? "instant" : strategy.method);
  console.log(`[strategy] ${instant ? "instant (no Claude call)" : strategy.method}`);
  res.flushHeaders?.();

  // ---- Sentence buffer shared across inner LLM calls (tool loop iterations) ----
  let sentenceBuf = "";
  const pending: Promise<void>[] = [];

  // The browser drops the connection on STOP: make no more calls after that.
  let cancelled = false;
  res.on("close", () => { if (!res.writableEnded) cancelled = true; });

  async function emit(sentence: string) {
    if (cancelled) return;
    const buf = await synthesizeSentence(sentence);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(buf.length, 0);
    res.write(len);
    res.write(buf);
    recordTts(sentence.length);
  }

  const flushSentence = (): boolean => {
    const m = sentenceBuf.match(/^(.{15,}?[.!?])(\s+|$)/s);
    if (!m) return false;
    pending.push(emit(m[1].trim()));
    sentenceBuf = sentenceBuf.slice(m[0].length);
    return true;
  };

  const endFrame = Buffer.alloc(4); endFrame.writeUInt32BE(0, 0);

  try {
    // Make per-turn context available to tools (e.g. weather fallback).
    setUserContext({ location: userLocation });

    // Let sub-agents push throttled status lines into this same TTS stream.
    // Cleared in the finally block so later turns can't bleed narration into
    // an already-closed response.
    setNarrator(async (sentence: string) => {
      await emit(sentence.trim());
    });

    appendTurn("user", text);
    const gate = safetyGate.beginTurn(text);
    const turnPrompt = feedbackPrompt() + strategy.prompt + gate.prompt;
    // Planning is silent, so say something while it happens.
    if (strategy.method === "plan" && !instant && !budget().over) pending.push(emit("Let me work that out, Ris."));
    if (turnId) beginExchange(turnId, text);

    // Per-turn context travels with the current message, not the system prompt,
    // so the cached persona and history stay byte-identical between turns.
    const turnContext = userLocation
      ? `${turnPrompt}\n\nLive context:\n- The user is physically located at approximately latitude ${userLocation.lat.toFixed(4)}, longitude ${userLocation.lng.toFixed(4)} (shared from their browser). Use this when answering 'where am I', 'what's near me', 'the weather here', or any other location-aware question. The user has not necessarily told you the city name — infer it from the coordinates if helpful.`
      : turnPrompt;
    let messages: MessageParam[] = buildTurnMessages(getHistory().slice(0, -1), {
      text,
      image,
      context: turnContext,
    });

    let fullReply = "";
    let announcedLook = false;
    // Tracks tool calls whose results indicate failure so we can annotate the
    // stored assistant turn. Without this, a "I deleted it" lie gets persisted
    // and reinforces itself on subsequent turns.
    const unresolvedIssues: string[] = [];
    const MAX_ITERATIONS = 15; // agentic browser tasks easily need 8-10 tool calls

    if (instant) sentenceBuf = fullReply = instant;

    for (let iter = 0; !instant && iter < MAX_ITERATIONS && !cancelled; iter++) {
      if (budget().over) {
        console.warn(`[budget] daily limit of $${budget().limit} reached; not calling Claude`);
        sentenceBuf += `${sentenceBuf ? " " : ""}I've reached today's spending limit, Ris, so I'm limited to simple things like the time, volume and opening apps until tomorrow.`;
        break;
      }
      const stream = anthropic().messages.stream({
        model: config.claudeModel,
        // Agentic turns can issue many tool calls; give enough room to think,
        // call, iterate, and still produce a spoken reply. Haiku is cheap.
        max_tokens: 2000,
        system: cachedSystem(SYSTEM_PROMPT),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        tools: getAllTools() as any,
        messages: cachedMessages(messages),
        // Guarantees the plan comes before any action.
        ...(strategy.method === "plan" && iter === 0
          ? { tool_choice: { type: "tool" as const, name: "make_plan" } }
          : {}),
      });

      stream.on("text", (delta: string) => {
        sentenceBuf += delta;
        fullReply += delta;
        while (flushSentence()) {}
      });

      await new Promise<void>((resolve, reject) => {
        stream.on("end", resolve);
        stream.on("error", reject);
      });

      const finalMsg = await stream.finalMessage();

      // Record token cost per inner call.
      if (finalMsg.usage) recordLlm(config.claudeModel, finalMsg.usage);

      // If Claude asked for tools, run them and loop. Otherwise we're done.
      if (finalMsg.stop_reason !== "tool_use") break;

      const toolUses = finalMsg.content.filter((b): b is Extract<typeof b, { type: "tool_use" }> => b.type === "tool_use");
      if (toolUses.length === 0) break;

      if (cancelled) break; // stopped before these tools ran

      const toolResults = await Promise.all(toolUses.map(async (t) => {
        const started = Date.now();
        const risk = classifyTool(t.name, t.input as Record<string, unknown>);

        // Safety gate: destructive calls run only if this exact call was held
        // last turn and the user has now said yes.
        if (!gate.allow(t.name, t.input as Record<string, unknown>)) {
          console.log(`[tool] ⛔ HOLD ${t.name} (destructive, not confirmed)`);
          const content = safetyHoldMessage(t.name, t.input as Record<string, unknown>);
          unresolvedIssues.push(`${t.name} was HELD pending confirmation and did NOT execute`);
          return { type: "tool_result" as const, tool_use_id: t.id, content };
        }

        const tag = risk === "destructive" ? "💥" : risk === "write" ? "✏️" : "→";
        console.log(`[tool] ${tag} ${t.name}`, JSON.stringify(t.input).slice(0, 200));
        // Give TTS narration time to actually be heard before a destructive
        // action lands. Without this the Gmail/Drive API call completes while
        // Gideon is still saying "deleting now, Ris." Feels wrong.
        if (risk === "destructive") {
          await new Promise((r) => setTimeout(r, 1500));
        }
        // Always say so out loud: looking at the screen must never be silent.
        if (isLookTool(t.name) && !announcedLook) {
          announcedLook = true;
          pending.push(emit("Looking at your screen."));
        }
        const { text: content, blocks } = splitCapture(t.name, await runTool(t.name, t.input as Record<string, unknown>));
        console.log(`[tool] ← ${t.name} (${Date.now() - started}ms): ${content.slice(0, 180)}`);
        // Auth-error triage: catch broken tokens early so Gideon knows to apologize
        // instead of hallucinating, and the user sees the exact fix command.
        const authErr = detectAuthError(t.name, content);
        if (authErr) {
          const service = t.name.replace(/^mcp__/, "").split("__")[0];
          console.error(`[auth] 🔴 ${t.name} failed with ${authErr}. Fix: npm --workspace backend run auth -- ${service}`);
          unresolvedIssues.push(`${t.name} failed with ${authErr} and did NOT execute`);
          return {
            type: "tool_result" as const, tool_use_id: t.id,
            content: `AUTH_ERROR: ${authErr}. The ${service} integration needs re-authorization. Tell Ris: "The ${service} connection needs re-auth — run 'npm run auth -- ${service}' in the terminal." Do NOT retry this tool.`,
          };
        }
        if (looksLikeFailure(content)) {
          unresolvedIssues.push(`${t.name} returned an error — action did NOT complete`);
        }
        return { type: "tool_result" as const, tool_use_id: t.id, content: blocks ?? content };
      }));

      messages = [
        ...messages,
        { role: "assistant", content: finalMsg.content },
        { role: "user", content: toolResults },
      ];
    }

    // Tail sentence (no trailing punctuation).
    const tail = sentenceBuf.trim();
    if (tail) pending.push(emit(tail));
    const warning = takeBudgetWarning();
    if (warning) pending.push(emit(warning));

    await Promise.all(pending);

    // Persist the assistant turn. If any tool was held or failed and never
    // resolved this turn, append a system note so the next turn doesn't
    // treat today's spoken reply as evidence that the action happened.
    if (fullReply.trim()) {
      let stored = fullReply.trim();
      if (unresolvedIssues.length > 0) {
        const note = `[SYSTEM NOTE — not spoken: ${unresolvedIssues.join("; ")}. Any statement above claiming completion is INACCURATE. On the next turn, correct the record if the user references this action.]`;
        stored = `${stored}\n\n${note}`;
        console.warn(`[converse] annotated assistant turn with ${unresolvedIssues.length} unresolved issue(s)`);
      }
      appendTurn("assistant", stored);
      if (turnId) completeExchange(turnId, stored);
    }

    res.write(endFrame);
    res.end();
  } catch (err) {
    console.error("[converse]", err);
    if (!res.headersSent) res.status(500).json({ error: (err as Error).message });
    else {
      // Say what went wrong instead of going silent.
      const outOfCredit = /credit balance is too low/i.test((err as Error).message);
      await emit(outOfCredit
        ? "I'm out of Anthropic credit, Ris. Top it up and I'll be back."
        : "Something went wrong on my end, Ris. The details are in the backend log.",
      ).catch((e) => console.error("[converse] could not speak the error:", (e as Error).message));
      if (!cancelled) res.write(endFrame);
      res.end();
    }
  } finally {
    setNarrator(null);
  }
}
