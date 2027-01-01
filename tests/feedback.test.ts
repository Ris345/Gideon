import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThumbHold } from "../frontend/src/gestures.ts";

const store = join(mkdtempSync(join(tmpdir(), "gideon-")), "feedback.json");
process.env.GIDEON_FEEDBACK_PATH = store;
const fb = await import("../backend/src/feedback.ts");
const saved = () => JSON.parse(readFileSync(store, "utf8"));

test("no ratings adds nothing to the prompt", () => {
  assert.equal(fb.feedbackPrompt(), "");
});

test("a rating given mid-reply attaches to that reply", () => {
  fb.beginExchange("a", "first question");
  fb.completeExchange("a", "first answer");
  fb.beginExchange("b", "second question");
  assert.equal(fb.rateExchange("b", "up"), true);
  fb.completeExchange("b", "second answer");
  assert.equal(saved().length, 1);
  assert.equal(saved()[0].reply, "second answer");
  assert.match(fb.feedbackPrompt(), /Liked[^]*second answer/);
});

test("changing a vote replaces it", () => {
  fb.rateExchange("b", "down");
  assert.deepEqual(fb.feedbackCounts(), { up: 0, down: 1 });
  assert.match(fb.feedbackPrompt(), /Disliked[^]*second answer/);
  assert.doesNotMatch(fb.feedbackPrompt(), /Liked —/);
});

test("unknown turns are rejected", () => {
  assert.equal(fb.rateExchange("nope", "up"), false);
});

test("a held thumb fires once, and again only after release", () => {
  const h = new ThumbHold(600, 300);
  const fired: number[] = [];
  const feed = (from: number, to: number, g: "up" | "down" | null) => {
    for (let t = from; t <= to; t += 100) if (h.update(g, t)) fired.push(t);
  };
  feed(0, 2000, "up");
  assert.deepEqual(fired, [600]);
  feed(2100, 2600, null);
  feed(2700, 3300, "up");
  assert.deepEqual(fired, [600, 3300]);
});

test("brief flashes are ignored, flicker is tolerated, flipping restarts the hold", () => {
  const h = new ThumbHold(600, 300);
  assert.equal(h.update("up", 0), null);
  assert.equal(h.update("up", 300), null);
  assert.equal(h.update(null, 400), null);
  assert.equal(h.update("up", 600), "up");
  assert.equal(h.update("down", 700), null);
  assert.equal(h.update("down", 1000), null);
  assert.equal(h.update("down", 1300), "down");
  assert.equal(h.update(null, 2000), null);
  assert.equal(h.update("up", 2100), null);
  assert.equal(h.update("up", 2900), null); // gap too long: hold restarts
});
