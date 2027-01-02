import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { instantReply } from "../backend/src/instant.ts";

const store = join(mkdtempSync(join(tmpdir(), "use-")), "usage.json");
process.env.GIDEON_USAGE_PATH = store;
process.env.GIDEON_DAILY_LIMIT_USD = "1";
const u = await import("../backend/src/usage.ts");
const haiku = (usd: number) => u.recordLlm("claude-haiku-4-5", { input_tokens: usd * 1e6, output_tokens: 0 });

test("the limit warns once at 80%, then stops, and survives a restart", () => {
  haiku(0.5);
  assert.equal(u.budget().over, false);
  assert.equal(u.takeBudgetWarning(), null);
  haiku(0.35);
  assert.match(u.takeBudgetWarning() ?? "", /80|85/);
  assert.equal(u.takeBudgetWarning(), null);
  haiku(0.2);
  assert.equal(u.budget().over, true);
  assert.ok(JSON.parse(readFileSync(store, "utf8")).cost > 1);
});
test("speech has its own limit, which Claude spending does not use up", () => {
  assert.equal(u.speechBudget().spent, 0);
  u.recordStt(30 * 60); // $0.18
  assert.equal(u.speechBudget().over, false);
  u.recordTts(5000); // $0.075
  assert.equal(u.speechBudget().over, true);
});
test("a new day starts from zero", () => {
  assert.equal(u.budget(new Date(Date.now() + 36 * 3600_000)).over, false);
});

const calls: string[] = [];
const tools = (results: Record<string, object>) => async (name: string, input: object) => {
  calls.push(`${name} ${JSON.stringify(input)}`);
  return JSON.stringify(results[name] ?? { ok: true });
};
test("simple requests are answered without Claude", async () => {
  const at = new Date(2027, 0, 2, 15, 5);
  assert.equal(await instantReply("Hey Gideon, what time is it?", tools({}), at), "It's 3:05 PM, Ris.");
  assert.match(await instantReply("What day is it today?", tools({}), at) ?? "", /Saturday, January 2/);
  assert.equal(await instantReply("Set the volume to 30%.", tools({})), "Volume's at 30 percent.");
  assert.equal(await instantReply("Turn it up a bit", tools({ get_volume: { ok: true, volume: 90 } })), "Volume's at 100 percent.");
  assert.equal(await instantReply("Can you open VS Code please?", tools({})), "Opening Visual Studio Code.");
  assert.equal(calls.at(-1), 'open_app {"name":"Visual Studio Code"}');
});
test("anything more complex, or that fails, goes to Claude", async () => {
  for (const t of ["What time is it in Tokyo?", "Open my Gmail", "Open Slack and message Sam", "Yes", "Stop the music in an hour", "What day is Christmas?"]) {
    assert.equal(await instantReply(t, tools({})), null, t);
  }
  assert.equal(await instantReply("Open Slack", tools({ open_app: { error: "not installed" } })), null);
  assert.equal(await instantReply("Pause the music", tools({ music_now_playing: { ok: true, state: "paused" } })), null);
});
