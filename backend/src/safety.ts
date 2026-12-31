/**
 * Safety classifier + verbal-confirmation gate for tool calls.
 *
 * Every tool call is classified as `read` | `write` | `destructive` based on
 * the (de-namespaced) tool name. `destructive` calls return a SAFETY_HOLD
 * stub to the model instead of actually running; the model must then describe
 * the action and the user must say "yes"/"confirm" on the next turn for the
 * same tool to execute.
 *
 * This is pattern-matching, not provable safety. Edge cases slip through —
 * review the patterns when adding new tool servers.
 */

export type Risk = "read" | "write" | "destructive";

// Destructive = irreversible or externally visible (email send, file delete,
// event remove). Even "unsend" is still destructive (user-visible action).
const DESTRUCTIVE_PATTERNS: RegExp[] = [
  /\bsend\b/i,
  /\bdelete\b/i,
  /\bremove\b/i,
  /\btrash\b/i,
  /\bpurge\b/i,
  /\bunsend\b/i,
  /\bdrop\b/i,
  /\breply\b/i,          // email reply = sent email
  /\bforward\b/i,
  /\bshare\b/i,           // sharing a Drive file externally
  /\brevoke\b/i,
  // Filesystem writes that change existing file location/contents on the user's
  // Mac. Not strictly destructive (the data is preserved) but user wants
  // explicit verbal confirmation on every move/copy of their own files.
  /\bmove\b/i,
  /\bcopy\b/i,
];

// Write = reversible local changes (create event, draft email, label, update).
const WRITE_PATTERNS: RegExp[] = [
  /\bcreate\b/i,
  /\bupdate\b/i,
  /\bmodify\b/i,
  /\bwrite\b/i,
  /\bupload\b/i,
  /\binsert\b/i,
  /\bpost\b/i,
  /\bsave\b/i,
  /\bput\b/i,
  /\bedit\b/i,
  /\badd\b/i,
  /\bdraft\b/i,
  /\blabel\b/i,
  /\bmark\b/i,
];

export function classifyTool(toolName: string, input?: Record<string, unknown>): Risk {
  // Strip the "mcp__<server>__" prefix so we classify on the real action verb.
  const bare = toolName.replace(/^mcp__[^_]+__/, "");

  // Playwright escape hatch: navigating to or interacting with sensitive sites
  // (Gmail, Drive, Calendar web UIs) is treated as destructive so the browser
  // can't be used to bypass a safety hold on the typed MCP tools.
  if (toolName.startsWith("mcp__playwright__")) {
    const serialized = JSON.stringify(input ?? "").toLowerCase();
    const SENSITIVE_HOSTS = [
      "mail.google.com", "gmail.com",
      "drive.google.com", "docs.google.com", "sheets.google.com",
      "calendar.google.com",
      "github.com/", "gitlab.com/",
      "bank", "chase.com", "wellsfargo.com",
    ];
    if (SENSITIVE_HOSTS.some((h) => serialized.includes(h))) return "destructive";
  }

  // Local chrome_* tools operate on the user's REAL Chrome. Closing a single
  // tab is reversible (Cmd+Shift+T) so classify as write. The tool spec forces
  // callers to pass a specific tabIndex per call, so there is no bulk-close
  // code path to gate here.
  if (toolName === "chrome_close_tab") return "write";

  for (const r of DESTRUCTIVE_PATTERNS) if (r.test(bare)) return "destructive";
  for (const r of WRITE_PATTERNS) if (r.test(bare)) return "write";
  return "read";
}

const CONFIRMATION_PATTERNS: RegExp[] = [
  /\byes\b/i,
  /\byeah\b/i,
  /\byep\b/i,
  /\byup\b/i,
  /\bconfirm(ed|ing)?\b/i,
  /\bgo ahead\b/i,
  /\bdo it\b/i,
  /\bsend it\b/i,
  /\bplease (do|send)\b/i,
  /\babsolutely\b/i,
  /\bcorrect\b/i,
  /\bcorrect that\b/i,
  /\bapproved?\b/i,
];

const DENIAL_PATTERNS: RegExp[] = [
  /\bno\b/i,
  /\bnope\b/i,
  /\bnah\b/i,
  /\bcancel\b/i,
  /\bstop\b/i,
  /\bdon'?t\b/i,
  /\babort\b/i,
  /\bnevermind\b/i,
  /\bnever mind\b/i,
];

export function isConfirmation(userText: string): boolean {
  if (DENIAL_PATTERNS.some((r) => r.test(userText))) return false;
  return CONFIRMATION_PATTERNS.some((r) => r.test(userText));
}

export function safetyHoldMessage(toolName: string, input: Record<string, unknown>): string {
  return (
    `SAFETY_HOLD: "${toolName}" is classified as a destructive action and requires explicit verbal confirmation from the user before it will execute. ` +
    `The tool call was NOT performed. Do NOT retry this turn. ` +
    `Instead: describe to the user, in one short sentence, exactly what you were about to do — include the real recipient, subject, body summary, file name, or event details so they can catch mishearings. ` +
    `Then ask them to say "yes" or "confirm" to proceed. ` +
    `Call this tool again on the NEXT turn only after the user has verbally confirmed. ` +
    `If they say "no", "cancel", or similar, acknowledge and drop the action. ` +
    `Pending arguments were: ${JSON.stringify(input).slice(0, 500)}`
  );
}
