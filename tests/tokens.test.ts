import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedMessages, cachedSystem } from "../backend/src/promptCache.ts";
import { recordLlm, snapshot } from "../backend/src/usage.ts";
import { needsCamera } from "../frontend/src/visual.ts";

test("only the stable prompt is marked for caching", () => {
  const [a, b] = cachedSystem("persona", "\n\nlocation");
  assert.ok(a.cache_control);
  assert.equal(b.cache_control, undefined);
  assert.equal(cachedSystem("persona").length, 1);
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
