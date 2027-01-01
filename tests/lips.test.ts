import { test } from "node:test";
import assert from "node:assert/strict";
import { LipHistory } from "../frontend/src/lips.ts";

const record = (gaps: number[]) => {
  const h = new LipHistory();
  gaps.forEach((g, i) => h.add(g, i * 100));
  return h;
};

test("moving lips count as talking", () => {
  assert.equal(record([0.01, 0.05, 0.02, 0.06, 0.01]).during(0, 500).talking, true);
});
test("music while your mouth is still is rejected, even with one glitchy frame", () => {
  assert.equal(record([0.01, 0.012, 0.011, 0.09, 0.01]).during(0, 500).reason, "still");
  assert.equal(record([0.05, 0.051, 0.05, 0.052]).during(0, 500).reason, "still"); // mouth resting open
});
test("nobody on camera is rejected, and earlier talking does not count", () => {
  assert.equal(new LipHistory().during(0, 500).reason, "no face");
  assert.equal(record([0.01, 0.06, 0.01, 0.06]).during(5000, 6000).reason, "no face");
});
test("quiet talking with small lip movement still counts", () => {
  assert.equal(record([0.01, 0.018, 0.024, 0.012, 0.025]).during(0, 500).talking, true);
});
