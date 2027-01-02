import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTurnMessages, cachedMessages, cachedSystem } from "../backend/src/promptCache.ts";
import { needsCamera } from "../frontend/src/visual.ts";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.GIDEON_USAGE_PATH = join(mkdtempSync(join(tmpdir(), "tok-")), "usage.json");
const { recordLlm, snapshot } = await import("../backend/src/usage.ts");

// What the API caches on: the content, ignoring the markers themselves.
const plain = (m: { role: string; content: unknown }) => JSON.stringify({
  role: m.role,
  content: (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content as object[])
    .map((b) => ({ ...b, cache_control: undefined })),
});

test("the next turn reuses the cached history whatever the method or context", () => {
  const past = [{ role: "user" as const, content: "hi" }, { role: "assistant" as const, content: "Hello, Ris." }];
  const first = buildTurnMessages(past, { text: "time?", context: "location A" });
  const second = buildTurnMessages(
    [...past, { role: "user", content: "time?" }, { role: "assistant", content: "Noon." }],
    { text: "compare x and y", context: "location B, call make_plan", image: "abc" },
  );
  assert.deepEqual(second.slice(0, 2).map(plain), first.slice(0, 2).map(plain));
  assert.match(JSON.stringify(first[1]), /cache_control/);      // end of history is marked
  assert.doesNotMatch(JSON.stringify(first[2]), /cache_control/); // per-turn text is not
});
test("a request never exceeds the API limit of 4 cache markers", () => {
  const turn = buildTurnMessages([{ role: "user", content: "a" }, { role: "assistant", content: "b" }], { text: "c" });
  const all = JSON.stringify([cachedSystem("persona"), cachedMessages(turn)]);
  assert.ok((all.match(/cache_control/g) ?? []).length <= 4);
  assert.equal(buildTurnMessages([], { text: "first ever" }).length, 1);
});
test("only the newest message is marked, without changing the original", () => {
  const messages = [{ role: "user" as const, content: "a" }, { role: "user" as const, content: "b" }];
  const out = cachedMessages(messages);
  assert.equal(out[0].content, "a");
  assert.deepEqual(out[1].content, [{ type: "text", text: "b", cache_control: { type: "ephemeral" } }]);
  assert.equal(messages[1].content, "b");
});
test("cached tokens are priced as cached, and Sonnet as Sonnet", () => {
  const use = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000 };
  recordLlm("claude-haiku-4-5", use);
  assert.equal(snapshot().totalCost, 1.35);
  recordLlm("claude-sonnet-4-6", use);
  assert.equal(snapshot().totalCost, 5.4);
});
test("the camera is used only for visual questions", () => {
  for (const t of ["What am I holding?", "How do I look?", "what's this"]) assert.ok(needsCamera(t), t);
  for (const t of ["What time is it?", "Will it rain on Monday?", "Text Mom I'm late"]) assert.ok(!needsCamera(t), t);
});
