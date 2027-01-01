/**
 * Picks a prompting method per request, with no extra model call:
 *   direct   (zero-shot)        quick questions and single actions
 *   examples (few-shot)         writing something in Ris's voice
 *   plan     (chain of thought) several steps: split up before acting
 *
 * This is the first guess. Claude can still choose to plan a "direct" request
 * by calling make_plan itself. Plans are tool input, so they are never spoken.
 */
import type { LocalToolSpec } from "./tools/index.js";

export type Method = "direct" | "examples" | "plan";
export interface Strategy { method: Method; prompt: string }

const PLANNING = /\b(plan|compare|analy[sz]e|figure out|work out|organi[sz]e|prioriti[sz]e|step by step|pros and cons|help me decide|strategy|prepare for|based on (that|what|my))\b/i;
const WRITING = /\b(write|draft|compose|reword|rephrase|reply to|respond to|email|text|message|tell)\b/i;
const ACTIONS = /\b(find|check|search|look up|open|close|send|text|email|message|tell|create|schedule|book|add|move|copy|play|remind|summari[sz]e|read|write|draft|get|set|pick)\b/gi;
const JOINED = /\b(and|then|after that|also|before)\b|,/i;

const PLAN_PROMPT =
  "\n\nThis request has several parts. Call make_plan first, then carry the plan out.";

const EXAMPLES_PROMPT = `

Examples of writing for Ris (short, natural, no sign-off; never reuse these details):
- "tell Sam I'm running late" → "Hey, running about 10 behind. See you soon!"
- "email my landlord about the sink" → "Hi, the kitchen sink has started leaking under the cabinet. Could someone take a look this week? Thanks."
- "say no to Jo's party, nicely" → "Thanks so much for the invite! I can't make it this time, but have a great night."
If a detail is missing and matters, ask for it; never invent one.`;

export function chooseStrategy(text: string): Strategy {
  const actions = new Set((text.match(ACTIONS) ?? []).map((a) => a.toLowerCase()));
  const words = text.trim().split(/\s+/).length;
  const writing = WRITING.test(text);

  if (words >= 4 && (PLANNING.test(text) || (actions.size >= 2 && JOINED.test(text)))) {
    return { method: "plan", prompt: PLAN_PROMPT + (writing ? EXAMPLES_PROMPT : "") };
  }
  if (words >= 3 && writing) return { method: "examples", prompt: EXAMPLES_PROMPT };
  return { method: "direct", prompt: "" };
}

export const MAKE_PLAN_SPEC: LocalToolSpec = {
  name: "make_plan",
  description:
    "Silently break a request into smaller steps BEFORE acting. Use when it needs two or more " +
    "dependent steps or a careful comparison. Skip it for simple questions, single actions and " +
    "confirmations. Call it alone, once, before any other tool. Ris does not hear the plan.",
  input_schema: {
    type: "object",
    properties: {
      goal: { type: "string", description: "What Ris actually wants, in one sentence." },
      steps: {
        type: "array",
        items: { type: "string" },
        description: "2-6 short steps in order, naming the tool for each where one is needed.",
      },
      unknowns: { type: "string", description: "Missing details that could change the plan, if any." },
    },
    required: ["goal", "steps"],
  },
};

export function makePlan(input: Record<string, unknown>): string {
  const steps = Array.isArray(input.steps) ? input.steps.map(String) : [];
  console.log(`[plan] ${String(input.goal ?? "")}\n${steps.map((s, i) => `  ${i + 1}. ${s}`).join("\n")}`);
  return JSON.stringify({
    planned: steps.length,
    next:
      "Nothing has been done yet. Carry out the steps in order, checking each result before the next and " +
      "adjusting if one fails. Ask Ris only if an unknown blocks you. Safety holds still apply. " +
      "Do not read the plan aloud; finish with the outcome in 1-2 sentences.",
  });
}
