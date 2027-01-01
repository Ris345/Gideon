import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyTool, SafetyGate } from "../backend/src/safety.ts";

test("risky tools are destructive however they are spelled", () => {
  for (const name of [
    "send_imessage", "move_file", "copy_file",
    "mcp__gmail__send_email", "mcp__gmail__delete_email", "mcp__gmail__batch_delete_emails",
    "mcp__calendar__delete-event", "mcp__workspace_docs__delete_file", "mcp__workspace_docs__shareFile",
  ]) assert.equal(classifyTool(name, {}), "destructive", name);
});

test("harmless tools are not held", () => {
  for (const name of [
    "get_weather", "read_file", "search_files", "create_dir", "get_clipboard", "chrome_close_tab",
    "mcp__gmail__search_emails", "mcp__gmail__draft_email", "mcp__calendar__list-events",
    "mcp__memory__delete_entities", "mcp__playwright__browser_mouse_move_xy",
  ]) assert.notEqual(classifyTool(name, {}), "destructive", name);
});

test("browser access to sensitive sites is held, typing about them is not", () => {
  assert.equal(classifyTool("mcp__playwright__browser_navigate", { url: "https://mail.google.com" }), "destructive");
  assert.equal(classifyTool("mcp__playwright__browser_type", { ref: "e1", text: "bank holidays" }), "write");
});

const msg = { to: "+15550000000", body: "late" };
const held = () => {
  const gate = new SafetyGate();
  assert.equal(gate.beginTurn("text Mom", 0).allow("send_imessage", msg), false);
  return gate;
};

test("yes approves the held call once, regardless of key order", () => {
  const turn = held().beginTurn("Yes, send it.", 1000);
  assert.match(turn.prompt, /send_imessage/);
  assert.equal(turn.allow("send_imessage", { body: "late", to: "+15550000000" }), true);
  assert.equal(turn.allow("send_imessage", msg), false);
});

test("yes does not approve anything else", () => {
  assert.equal(new SafetyGate().beginTurn("yes", 0).allow("send_imessage", msg), false);
  assert.equal(held().beginTurn("yes", 1).allow("send_imessage", { ...msg, body: "other" }), false);
  assert.equal(held().beginTurn("yes", 1).allow("move_file", {}), false);
});

test("no, chatter, stale and skipped confirmations approve nothing", () => {
  assert.equal(held().beginTurn("no", 1).allow("send_imessage", msg), false);
  assert.equal(held().beginTurn("yeah so then I told her we could meet up at the place later", 1).allow("send_imessage", msg), false);
  assert.equal(held().beginTurn("yes", 121_000).allow("send_imessage", msg), false);
  const gate = held();
  gate.beginTurn("what time is it", 1);
  assert.equal(gate.beginTurn("yes", 2).allow("send_imessage", msg), false);
});
