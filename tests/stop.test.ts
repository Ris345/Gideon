import { test } from "node:test";
import assert from "node:assert/strict";
import { isStopCommand } from "../frontend/src/handsFree.ts";

test("stop commands interrupt, other sentences do not", () => {
  for (const t of ["Stop.", "STOP!", "Gideon, stop.", "Okay stop talking", "Stop, stop, stop.", "Shut up.", "That's enough.", "Never mind."]) assert.ok(isStopCommand(t), t);
  for (const t of ["", "Gideon", "Don't stop", "Where is the bus stop?", "Stop the music", "Thank you."]) assert.ok(!isStopCommand(t), t);
});
