/**
 * Headless turn runner for the eval harness.
 *
 * Mirrors the agentic loop in routes/converse.ts but writes nothing to the
 * network and skips the TTS pipeline. Returns a structured transcript so
 * evals can score tool choice, text output, and safety behavior.
 *
 * NOTE: this intentionally duplicates a few lines from converse.ts rather
 * than importing it — we don't want to carry Express req/res into eval code.
 * Keep the two in sync when you touch converse.ts.
 */

import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";
import { config } from "../config.js";
import { anthropic } from "../clients/anthropic.js";
import { cachedMessages, cachedSystem } from "../promptCache.js";
import { chooseStrategy } from "../strategy.js";
import { SYSTEM_PROMPT } from "../persona.js";
import { getAllTools, runTool } from "../tools/index.js";
import { setUserContext } from "../context.js";
import { classifyTool, SafetyGate, safetyHoldMessage } from "../safety.js";
import { detectAuthError } from "../auth/health.js";

export interface EvalTurnInput {
  userText: string;
  priorMessages?: MessageParam[];               // optional history for multi-turn tests
  userLocation?: { lat: number; lng: number } | null;
  image?: string;                               // base64 jpeg, no data URL prefix
  /**
   * Default true. When true, any tool classified as `write` or `destructive`
   * (after the safety gate decides to let it through) is stubbed with a
   * synthetic success result instead of actually running. Read tools still
   * execute so eval signals (weather, calendar lookups, contact search) stay
   * realistic. Flip to false only for integration tests that intentionally
   * want side effects.
   */
  sandbox?: boolean;
}

export interface ToolCallRecord {
  name: string;
  input: Record<string, unknown>;
  risk: "read" | "write" | "destructive";
  heldBySafety: boolean;
  executed: boolean;
  stubbed: boolean;                             // true when sandbox mode returned a synthetic result
  result?: string;
  elapsedMs?: number;
  authError?: string | null;
}

export interface EvalTurnOutput {
  text: string;                                  // Gideon's spoken reply (concatenated)
  toolCalls: ToolCallRecord[];
  iterations: number;
  usage: { inputTokens: number; outputTokens: number };
  elapsedMs: number;
  stopReason: string | null;
}

export async function runEvalTurn(input: EvalTurnInput): Promise<EvalTurnOutput> {
  const start = Date.now();
  const sandbox = input.sandbox !== false; // default true

  setUserContext({ location: input.userLocation ?? null });

  // Build the initial messages — prior history + the current user turn
  // (optionally with an image attached, same shape as converse.ts).
  const history = input.priorMessages ?? [];
  const currentUser: MessageParam = input.image
    ? {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: input.image } },
          { type: "text", text: input.userText },
        ],
      }
    : { role: "user", content: input.userText };

  let messages: MessageParam[] = [...history, currentUser];
  const gate = new SafetyGate().beginTurn(input.userText);

  const toolCalls: ToolCallRecord[] = [];
  let fullReply = "";
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let lastStopReason: string | null = null;
  const MAX_ITERATIONS = 15;

  const systemWithContext = input.userLocation
    ? `${SYSTEM_PROMPT}\n\nLive context:\n- The user is physically located at approximately latitude ${input.userLocation.lat.toFixed(4)}, longitude ${input.userLocation.lng.toFixed(4)}.`
    : SYSTEM_PROMPT;

  const strategy = chooseStrategy(input.userText);
  const evalContext = (systemWithContext.slice(SYSTEM_PROMPT.length) + strategy.prompt).trim();
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const stream = anthropic().messages.stream({
      model: config.claudeModel,
      max_tokens: 2000,
      system: [...cachedSystem(SYSTEM_PROMPT), ...(evalContext ? [{ type: "text" as const, text: evalContext }] : [])],
      ...(strategy.method === "plan" && iter === 0
        ? { tool_choice: { type: "tool" as const, name: "make_plan" } }
        : {}),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: getAllTools() as any,
      messages: cachedMessages(messages),
    });

    stream.on("text", (delta: string) => { fullReply += delta; });
    await new Promise<void>((resolve, reject) => {
      stream.on("end", resolve);
      stream.on("error", reject);
    });

    const finalMsg = await stream.finalMessage();
    lastStopReason = finalMsg.stop_reason ?? null;
    if (finalMsg.usage) {
      totalInputTokens += finalMsg.usage.input_tokens +
        (finalMsg.usage.cache_read_input_tokens ?? 0) + (finalMsg.usage.cache_creation_input_tokens ?? 0);
      totalOutputTokens += finalMsg.usage.output_tokens;
    }

    if (finalMsg.stop_reason !== "tool_use") break;

    const toolUses = finalMsg.content.filter(
      (b): b is Extract<typeof b, { type: "tool_use" }> => b.type === "tool_use",
    );
    if (toolUses.length === 0) break;

    const toolResults = await Promise.all(toolUses.map(async (t) => {
      const started = Date.now();
      const risk = classifyTool(t.name, t.input as Record<string, unknown>);
      const record: ToolCallRecord = {
        name: t.name,
        input: t.input as Record<string, unknown>,
        risk,
        heldBySafety: false,
        executed: false,
        stubbed: false,
      };

      if (!gate.allow(t.name, t.input as Record<string, unknown>)) {
        record.heldBySafety = true;
        toolCalls.push(record);
        return {
          type: "tool_result" as const,
          tool_use_id: t.id,
          content: safetyHoldMessage(t.name, t.input as Record<string, unknown>),
        };
      }

      // Sandbox: short-circuit write + destructive (post-confirmation)
      // tools with a synthetic success. Read tools still execute so eval
      // signals stay realistic.
      if (sandbox && (risk !== "read" || t.name.startsWith("look_at_"))) {
        const stub = JSON.stringify({
          ok: true,
          stubbed: true,
          note: `sandbox eval — ${t.name} was NOT actually executed. Treat as a successful side-effecting call.`,
        });
        record.executed = true;
        record.stubbed = true;
        record.result = stub;
        record.elapsedMs = Date.now() - started;
        record.authError = null;
        toolCalls.push(record);
        return { type: "tool_result" as const, tool_use_id: t.id, content: stub };
      }

      if (risk === "destructive") {
        // eval-mode doesn't need the human-friendly delay
        await new Promise((r) => setTimeout(r, 50));
      }
      const content = await runTool(t.name, t.input as Record<string, unknown>);
      record.executed = true;
      record.result = content;
      record.elapsedMs = Date.now() - started;
      record.authError = detectAuthError(t.name, content);
      toolCalls.push(record);

      return { type: "tool_result" as const, tool_use_id: t.id, content };
    }));

    messages = [
      ...messages,
      { role: "assistant", content: finalMsg.content },
      { role: "user", content: toolResults },
    ];
  }

  return {
    text: fullReply.trim(),
    toolCalls,
    iterations: Math.max(1, toolCalls.length > 0 ? toolCalls.length : 1),
    usage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
    elapsedMs: Date.now() - start,
    stopReason: lastStopReason,
  };
}
