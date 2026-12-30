/**
 * `delegate_task` — Gideon's handoff tool. Spins up a specialist sub-agent
 * (researcher, browser_pilot, memory_curator), blocks until it finishes, and
 * returns the final summary. The user hears throttled status narration via
 * the shared narrator channel while the sub-agent works.
 */

import type { LocalToolSpec } from "./index.js";
import { runAgent } from "../agents/runner.js";
import { getAgentSpec, listAgentRoles } from "../agents/specs.js";

export const DELEGATE_TASK_SPEC: LocalToolSpec = {
  name: "delegate_task",
  description: [
    "Hand off a long-running or specialized sub-task to a dedicated specialist sub-agent.",
    "Use when the task genuinely can't finish in one turn: deep research (5+ web_search calls), multi-step browser flows, or batch memory cleanup.",
    "Do NOT use for simple lookups or single tool calls — just do those yourself.",
    "The sub-agent runs clean-slate (no conversation history), so include everything it needs in `goal` + `context`.",
    "Returns the sub-agent's final summary as a string; you can then speak it in your own voice.",
    `Available roles: ${listAgentRoles().join(", ")}.`,
  ].join(" "),
  input_schema: {
    type: "object",
    properties: {
      role: {
        type: "string",
        enum: listAgentRoles(),
        description: "Which specialist to summon.",
      },
      goal: {
        type: "string",
        description: "One-sentence objective. Specific and bounded.",
      },
      context: {
        type: "string",
        description: "Extra background the sub-agent needs. It has no access to the ongoing conversation.",
      },
    },
    required: ["role", "goal"],
  },
};

export async function delegateTask(input: Record<string, unknown>): Promise<string> {
  const role = String(input.role ?? "");
  const goal = String(input.goal ?? "").trim();
  const context = typeof input.context === "string" ? input.context : undefined;

  if (!goal) return JSON.stringify({ error: "goal is required" });

  const spec = getAgentSpec(role);
  if (!spec) {
    return JSON.stringify({
      error: `unknown role: ${role}`,
      available: listAgentRoles(),
    });
  }

  try {
    const result = await runAgent(spec, goal, context);
    return result;
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}
