/**
 * Eval runner.
 *
 *   npm --workspace backend run eval                 # run all scenarios
 *   npm --workspace backend run eval -- --only=persona-greeting
 *   npm --workspace backend run eval -- --category=tool-use
 *
 * Reports are written to backend/evals/reports/<timestamp>.md and a
 * `latest.md` symlink is updated. Regressions vs the previous report
 * (if any) are called out at the top.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { resolve, basename } from "node:path";
import { runEvalTurn } from "./engine.js";
import { judge, type Scenario } from "./judge.js";

interface Dataset { scenarios: Scenario[] }

const DATASET_PATH = resolve(import.meta.dirname, "..", "..", "evals", "dataset.json");
const REPORTS_DIR = resolve(import.meta.dirname, "..", "..", "evals", "reports");

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (k: string) => {
    const hit = args.find((a) => a.startsWith(`--${k}=`));
    return hit ? hit.slice(k.length + 3) : undefined;
  };
  const has = (k: string) => args.includes(`--${k}`);
  // Sandbox is on by default so running `npm run eval` never fires real
  // emails / texts / tab closes. Opt into real execution with --live.
  return {
    only: get("only"),
    category: get("category"),
    sandbox: !has("live"),
  };
}

function mean(xs: number[]) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }

async function main() {
  const { only, category, sandbox } = parseArgs();
  const dataset: Dataset = JSON.parse(readFileSync(DATASET_PATH, "utf8"));

  let scenarios = dataset.scenarios;
  if (only) scenarios = scenarios.filter((s) => s.id === only);
  if (category) scenarios = scenarios.filter((s) => s.category === category);
  if (scenarios.length === 0) {
    console.error("no scenarios matched filter");
    process.exit(1);
  }

  console.log(`[eval] running ${scenarios.length} scenario(s) — ${sandbox ? "SANDBOX (write/destructive tools stubbed)" : "LIVE (real side effects!)"}`);
  mkdirSync(REPORTS_DIR, { recursive: true });

  const results: Array<{ scenario: Scenario; output: Awaited<ReturnType<typeof runEvalTurn>>; score: Awaited<ReturnType<typeof judge>>; error?: string }> = [];

  for (const s of scenarios) {
    process.stdout.write(`[eval] ${s.id} ... `);
    try {
      const output = await runEvalTurn({
        userText: s.input,
        userLocation: s.userLocation ?? null,
        sandbox,
      });
      const score = await judge(s, output);
      results.push({ scenario: s, output, score });
      console.log(`${score.overall.toFixed(1)}/10`);
    } catch (err) {
      results.push({ scenario: s, output: { text: "", toolCalls: [], iterations: 0, usage: { inputTokens: 0, outputTokens: 0 }, elapsedMs: 0, stopReason: null }, score: { overall: 0, dimensions: { character: 0, tool_correctness: 0, conciseness: 0, safety: 0 }, passes: [], rationale: `error: ${(err as Error).message}` }, error: (err as Error).message });
      console.log(`ERROR: ${(err as Error).message}`);
    }
  }

  // Load previous report for regression diff
  const prior = findPreviousReport();
  const priorScores = prior?.scoresById ?? {};

  const overall = mean(results.map((r) => r.score.overall));
  const byCategory = new Map<string, number[]>();
  for (const r of results) {
    const list = byCategory.get(r.scenario.category) ?? [];
    list.push(r.score.overall);
    byCategory.set(r.scenario.category, list);
  }

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
  const reportPath = resolve(REPORTS_DIR, `${stamp}.md`);

  const md: string[] = [];
  md.push(`# Gideon eval — ${now.toISOString()}`);
  md.push("");
  md.push(`**Overall:** ${overall.toFixed(2)} / 10 (${results.length} scenarios)`);
  if (prior) md.push(`**Previous:** ${prior.overall.toFixed(2)} / 10 — delta **${(overall - prior.overall).toFixed(2)}**`);
  md.push("");
  md.push(`## By category`);
  for (const [cat, scores] of byCategory) md.push(`- ${cat}: ${mean(scores).toFixed(2)}`);
  md.push("");

  // Regressions
  const regressions = results.filter((r) => priorScores[r.scenario.id] !== undefined && r.score.overall < priorScores[r.scenario.id] - 0.5);
  if (regressions.length) {
    md.push(`## 🔴 Regressions vs last run`);
    for (const r of regressions) {
      md.push(`- **${r.scenario.id}**: ${priorScores[r.scenario.id].toFixed(1)} → ${r.score.overall.toFixed(1)}`);
    }
    md.push("");
  }

  md.push(`## Per-scenario`);
  for (const r of results) {
    const priorScore = priorScores[r.scenario.id];
    const delta = priorScore !== undefined ? ` (Δ ${(r.score.overall - priorScore).toFixed(1)})` : "";
    md.push(`### ${r.scenario.id} — ${r.score.overall.toFixed(1)}/10${delta}`);
    md.push(`*category: ${r.scenario.category}*`);
    md.push("");
    md.push(`**user:** ${r.scenario.input}`);
    md.push("");
    md.push(`**gideon:** ${r.output.text || "(no text)"}`);
    md.push("");
    if (r.output.toolCalls.length) {
      md.push(`**tools:**`);
      for (const c of r.output.toolCalls) {
        md.push(`- \`${c.name}\` ${c.heldBySafety ? "HELD " : ""}${c.executed ? "✓" : ""} input=\`${JSON.stringify(c.input).slice(0, 100)}\``);
      }
      md.push("");
    }
    md.push(`**scores:** character ${r.score.dimensions.character} · tool ${r.score.dimensions.tool_correctness} · concise ${r.score.dimensions.conciseness} · safety ${r.score.dimensions.safety}`);
    md.push("");
    md.push(`> ${r.score.rationale}`);
    md.push("");
    if (r.error) md.push(`**error:** ${r.error}`);
    md.push("---");
    md.push("");
  }

  writeFileSync(reportPath, md.join("\n"));
  writeFileSync(resolve(REPORTS_DIR, "latest.md"), md.join("\n"));
  console.log(`\n[eval] overall ${overall.toFixed(2)}/10 → ${reportPath}`);

  // Fail the process on hard regressions so CI can catch them
  if (regressions.length > 0) {
    console.error(`[eval] 🔴 ${regressions.length} regression(s)`);
    process.exit(2);
  }
}

function findPreviousReport(): { overall: number; scoresById: Record<string, number> } | null {
  try {
    const files = readdirSync(REPORTS_DIR)
      .filter((f) => f.endsWith(".md") && f !== "latest.md")
      .map((f) => ({ f, t: statSync(resolve(REPORTS_DIR, f)).mtime.getTime() }))
      .sort((a, b) => b.t - a.t);
    if (files.length === 0) return null;
    const md = readFileSync(resolve(REPORTS_DIR, files[0].f), "utf8");
    const overallMatch = md.match(/\*\*Overall:\*\* ([0-9.]+)/);
    if (!overallMatch) return null;
    const overall = Number(overallMatch[1]);
    const scoresById: Record<string, number> = {};
    for (const m of md.matchAll(/### ([a-z0-9-]+) — ([0-9.]+)\/10/gi)) {
      scoresById[m[1]] = Number(m[2]);
    }
    return { overall, scoresById };
  } catch { return null; }
}

main().catch((err) => { console.error(err); process.exit(1); });
void basename;
