/**
 * Generic sub-agent tool loop.
 *
 * Each role (researcher, browser_pilot, memory_curator) is just a config
 * object: system prompt, model, allowed-tool picker, step/time budget. The
 * loop here owns the Anthropic call, tool dispatch, narration cadence, and
 * final-answer extraction. Sub-agents get a clean slate — they never see
 * Gideon's conversation history.
 */

import { anthropic } from "../clients/anthropic.js";
import { isMcpTool, callMcpTool } from "../mcp/client.js";
import { classifyTool } from "../safety.js";
import { cachedMessages, cachedSystem } from "../promptCache.js";
import { budget, recordLlm } from "../usage.js";
import { narrate, narrateForced } from "./narration.js";
import type { MessageParam } from "@anthropic-ai/sdk/resources/messages.js";

export type ToolSpec = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
};

// Server tools (web_search) have a different shape; we pass them opaque.
export type AnyToolSpec = ToolSpec | { type: string; name: string; [k: string]: unknown };

export interface AgentSpec {
  role: string;
  model: string;
  systemPrompt: string;
  maxSteps: number;
  maxMs: number;
  /** Resolved each call so late-boot MCP tools are visible. */
  pickTools: () => AnyToolSpec[];
  /** Short line narrated when the agent starts (user hears this). */
  intro: (goal: string) => string;
  /** Short verb for a tool_use event, e.g. "Checking Gmail". */
  narrateToolUse?: (toolName: string, input: Record<string, unknown>) => string | null;
}

export async function runAgent(
  spec: AgentSpec,
  goal: string,
  context?: string,
): Promise<string> {
  const start = Date.now();
  console.log(`[agent:${spec.role}] start — goal: ${goal.slice(0, 120)}`);
  await narrateForced(spec.intro(goal));

  const tools = spec.pickTools();
  const allowedNames = new Set(tools.map((t) => t.name));

  let messages: MessageParam[] = [
    {
      role: "user",
      content: context
        ? `Goal: ${goal}\n\nContext from orchestrator:\n${context}`
        : `Goal: ${goal}`,
    },
  ];

  for (let step = 0; step < spec.maxSteps; step++) {
    if (Date.now() - start > spec.maxMs) {
      const msg = `Sub-agent "${spec.role}" hit time budget (${spec.maxMs}ms) at step ${step}. Returning partial state.`;
      console.warn(`[agent:${spec.role}] ${msg}`);
      return msg;
    }

    if (budget().over) return `Sub-agent "${spec.role}" stopped: today's spending limit was reached before it finished.`;

    const res = await anthropic().messages.create({
      model: spec.model,
      max_tokens: 2000,
      system: cachedSystem(spec.systemPrompt),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tools: tools as any,
      messages: cachedMessages(messages),
    });

    if (res.usage) recordLlm(spec.model, res.usage);

    if (res.stop_reason !== "tool_use") {
      const text = res.content
        .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      console.log(`[agent:${spec.role}] done in ${step + 1} step(s) — ${text.slice(0, 160)}`);
      return text || `(${spec.role} finished with no textual answer)`;
    }

    const toolUses = res.content.filter(
      (b): b is Extract<typeof b, { type: "tool_use" }> => b.type === "tool_use",
    );
    if (toolUses.length === 0) break;

    const results = await Promise.all(
      toolUses.map(async (t) => {
        const input = (t.input ?? {}) as Record<string, unknown>;

        // Reject tools the spec didn't whitelist.
        if (!allowedNames.has(t.name)) {
          console.warn(`[agent:${spec.role}] blocked tool ${t.name} (not in allowlist)`);
          return {
            type: "tool_result" as const,
            tool_use_id: t.id,
            content: `Tool "${t.name}" is not available to the ${spec.role} sub-agent.`,
          };
        }

        // Sub-agents can't ask the user anything, so they never get to run
        // destructive tools; the orchestrator must do it behind the gate.
        if (classifyTool(t.name, input) === "destructive") {
          console.warn(`[agent:${spec.role}] ⛔ refused ${t.name} (destructive)`);
          return {
            type: "tool_result" as const,
            tool_use_id: t.id,
            content: `REFUSED: "${t.name}" needs Ris's spoken confirmation, which sub-agents cannot obtain. It was NOT performed. Do not look for another way to do it. Finish what you can and report this action as still needing confirmation.`,
          };
        }

        const narrationLine = spec.narrateToolUse?.(t.name, input);
        if (narrationLine) await narrate(narrationLine);

        const started = Date.now();
        console.log(`[agent:${spec.role}] → ${t.name}`, JSON.stringify(input).slice(0, 180));

        let content: string;
        try {
          if (isMcpTool(t.name)) {
            content = await callMcpTool(t.name, input);
          } else {
            content = JSON.stringify({ error: `local tool ${t.name} not dispatchable from sub-agent` });
          }
        } catch (err) {
          content = JSON.stringify({ error: (err as Error).message });
        }

        console.log(
          `[agent:${spec.role}] ← ${t.name} (${Date.now() - started}ms): ${content.slice(0, 160)}`,
        );
        return { type: "tool_result" as const, tool_use_id: t.id, content };
      }),
    );

    messages = [
      ...messages,
      { role: "assistant", content: res.content },
      { role: "user", content: results },
    ];
  }

  const msg = `Sub-agent "${spec.role}" hit step budget (${spec.maxSteps}). No final answer.`;
  console.warn(`[agent:${spec.role}] ${msg}`);
  return msg;
}
