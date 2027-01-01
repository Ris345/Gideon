import { test } from "node:test";
import assert from "node:assert/strict";
import { splitCapture } from "../backend/src/tools/screen.ts";
import { needsCamera } from "../frontend/src/visual.ts";

test("captures become an image block and never reach the log text", () => {
  const { text, blocks } = splitCapture("look_at_window", JSON.stringify({ app: "Terminal", image: "QUJD" }));
  assert.equal(blocks?.[1].type, "image");
  assert.match(text, /Terminal/);
  assert.doesNotMatch(text, /QUJD/);
});
test("errors and other tools pass through unchanged", () => {
  assert.deepEqual(splitCapture("look_at_screen", '{"error":"no"}'), { text: '{"error":"no"}' });
  assert.deepEqual(splitCapture("read_file", '{"image":"QUJD"}'), { text: '{"image":"QUJD"}' });
});
test("screen questions do not also send a webcam photo", () => {
  for (const t of ["Look at my screen", "What windows can you see?", "See this error in my terminal?"]) assert.ok(!needsCamera(t), t);
  assert.ok(needsCamera("What am I holding?"));
});
