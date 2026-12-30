/**
 * Sub-agent catalog. Each entry is a self-contained personality + toolset.
 * Edit the system prompts freely — they're what shape each specialist's style.
 */

import { getMcpToolSpecs } from "../mcp/client.js";
import type { AgentSpec, AnyToolSpec } from "./runner.js";

const SONNET = "claude-sonnet-4-6";
const HAIKU = "claude-haiku-4-5";

function mcpToolsMatching(prefix: string): AnyToolSpec[] {
  return getMcpToolSpecs().filter((t) => t.name.startsWith(prefix));
}

function mcpToolsFor(serverName: string): AnyToolSpec[] {
  return mcpToolsMatching(`mcp__${serverName}__`);
}

const RESEARCHER: AgentSpec = {
  role: "researcher",
  model: SONNET,
  maxSteps: 10,
  maxMs: 90_000,
  systemPrompt: [
    "You are Gideon's research specialist. You have one job: investigate the goal thoroughly and return a tight, source-backed brief.",
    "",
    "Rules:",
    "- Use web_search freely; cite every claim with a URL.",
    "- Prefer primary sources (official sites, documentation) over aggregators.",
    "- If the user memory graph (mcp__memory__*) has relevant stored facts, read them first.",
    "- Stop as soon as you have enough. Do not pad with filler.",
    "- Final answer: a crisp summary (5 sentences max) followed by a `Sources:` list. Markdown allowed.",
  ].join("\n"),
  pickTools: () => [
    { type: "web_search_20250305", name: "web_search", max_uses: 6 },
    ...mcpToolsFor("memory").filter((t) => /read|get|search|list|open/i.test(t.name)),
  ],
  intro: () => "On it. Doing a deeper dive.",
  narrateToolUse: (name) => {
    if (name === "web_search") return "Searching the web.";
    if (name.startsWith("mcp__memory__")) return "Checking what we already know.";
    return null;
  },
};

const BROWSER_PILOT: AgentSpec = {
  role: "browser_pilot",
  model: SONNET,
  maxSteps: 20,
  maxMs: 180_000,
  systemPrompt: [
    "You are Gideon's browser pilot. You operate the Playwright MCP tools to complete web tasks end-to-end.",
    "",
    "Rules:",
    "- Think in terms of small, verifiable steps: navigate, snapshot, locate, click, type, verify.",
    "- After every mutating action, take a snapshot or read_page to confirm the new state before proceeding.",
    "- If a selector is ambiguous, prefer visible text matches over CSS brittleness.",
    "- Never submit a form that spends money or sends a message unless the goal explicitly says to.",
    "- Final answer: a 1-3 sentence summary of what you did and the outcome (success/partial/blocked + why).",
    "",
    "YouTube handling:",
    "- You cannot play YouTube videos — the sandbox browser gets unskippable ads and the backend refuses navigate calls to youtube.com/youtu.be.",
    "- If the goal involves playing a YouTube video, return immediately with: 'This task should be run from the main orchestrator using chrome_new_tab, not me.' Do not attempt it.",
    "- You CAN use Playwright on non-YouTube sites normally.",
  ].join("\n"),
  pickTools: () => mcpToolsFor("playwright"),
  intro: () => "Taking over the browser.",
  narrateToolUse: (name) => {
    if (/navigate|goto/i.test(name)) return "Loading the page.";
    if (/click|press/i.test(name)) return "Clicking through.";
    if (/type|fill|form/i.test(name)) return "Filling the form.";
    if (/snapshot|read|screenshot/i.test(name)) return "Looking at the page.";
    return null;
  },
};

const MEMORY_CURATOR: AgentSpec = {
  role: "memory_curator",
  model: HAIKU,
  maxSteps: 12,
  maxMs: 60_000,
  systemPrompt: [
    "You are Gideon's memory curator. Your job is to tidy the knowledge graph without changing its meaning.",
    "",
    "Rules:",
    "- Read the full graph first.",
    "- Merge duplicate entities (same person/thing under different names).",
    "- Drop relations that are stale (dates in the past, resolved tasks) or contradicted by newer facts.",
    "- Never invent new facts. Only delete, merge, or rename.",
    "- Final answer: a bullet list of what you changed (added/deleted/merged counts + a few examples).",
  ].join("\n"),
  pickTools: () => mcpToolsFor("memory"),
  intro: () => "Cleaning up my memory a bit.",
  narrateToolUse: (name) => {
    if (/delete|remove/i.test(name)) return "Pruning stale facts.";
    if (/create|add/i.test(name)) return "Writing it down.";
    return null;
  },
};

const REGISTRY: Record<string, AgentSpec> = {
  researcher: RESEARCHER,
  browser_pilot: BROWSER_PILOT,
  memory_curator: MEMORY_CURATOR,
};

export function getAgentSpec(role: string): AgentSpec | null {
  return REGISTRY[role] ?? null;
}

export function listAgentRoles(): string[] {
  return Object.keys(REGISTRY);
}
