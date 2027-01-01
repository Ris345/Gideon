import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseStrategy } from "../backend/src/strategy.ts";

const cases = {
  direct: ["What time is it?", "Yes, send it.", "Yes", "Will it rain on Monday?", "Close my Gmail tab", "What am I holding?", "Tell me"],
  examples: ["Text Mom that I'm running late", "Draft an email to my landlord about the sink"],
  plan: [
    "Find a free evening this week and text Mom about dinner",
    "Check my calendar, then email Sam the times",
    "Compare the iPhone and the Pixel for me",
    "Help me plan my weekend",
  ],
};
for (const [method, texts] of Object.entries(cases)) {
  test(`${method} requests are recognised`, () => {
    for (const t of texts) assert.equal(chooseStrategy(t).method, method, t);
  });
}
