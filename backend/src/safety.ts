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
  // Strip the "mcp__<server>__" prefix so we classify on the real action verb,
  // then split snake_case / kebab-case / camelCase into words. Without this,
  // \b never matches inside "send_email" because "_" is a word character.
  const bare = toolName
    .replace(/^mcp__.+?__/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ");

  // Gideon's own notes: local, and tidying them is routine.
  if (toolName.startsWith("mcp__memory__")) return /^(read|search|open)\b/.test(bare) ? "read" : "write";

  // Playwright escape hatch: navigating to or interacting with sensitive sites
  // (Gmail, Drive, Calendar web UIs) is treated as destructive so the browser
  // can't be used to bypass a safety hold on the typed MCP tools.
  if (toolName.startsWith("mcp__playwright__")) {
    const { text: _typed, ...rest } = input ?? {}; // typed words alone go nowhere
    const serialized = JSON.stringify(rest).toLowerCase();
    const SENSITIVE_HOSTS = [
      "mail.google.com", "gmail.com",
      "drive.google.com", "docs.google.com", "sheets.google.com",
      "calendar.google.com",
      "github.com/", "gitlab.com/",
      "bank", "chase.com", "wellsfargo.com",
    ];
    if (SENSITIVE_HOSTS.some((h) => serialized.includes(h))) return "destructive";
    // Names like browser_mouse_move describe UI input, not file moves.
    return "write";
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

const PENDING_TTL_MS = 2 * 60_000;
// An open mic picks up chatter; a long utterance containing "yes" isn't consent.
const MAX_CONFIRMATION_WORDS = 12;

interface HeldCall { name: string; input: Record<string, unknown>; at: number }

/** Key-order-independent JSON, so equal arguments always compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v);
}

/**
 * Remembers what was held so that "yes" approves exactly that call, once, on
 * the very next turn. A "yes" with nothing pending, or with different
 * arguments, approves nothing.
 */
export class SafetyGate {
  private pending: HeldCall[] = [];

  beginTurn(userText: string, now = Date.now()) {
    const confirmed = isConfirmation(userText) &&
      userText.trim().split(/\s+/).length <= MAX_CONFIRMATION_WORDS;
    const approved = confirmed ? this.pending.filter((p) => now - p.at < PENDING_TTL_MS) : [];
    this.pending = [];

    return {
      /** True if the call may run; otherwise it is recorded as pending. */
      allow: (name: string, input: Record<string, unknown>): boolean => {
        if (classifyTool(name, input) !== "destructive") return true;
        const key = canonical(input);
        const i = approved.findIndex((a) => a.name === name && canonical(a.input) === key);
        if (i >= 0) { approved.splice(i, 1); return true; }
        this.pending.push({ name, input, at: now });
        return false;
      },
      /** Tells the model which exact calls were just approved. */
      prompt: approved.length === 0 ? "" :
        "\n\nRis has just confirmed the held call(s) below. Issue each one now with exactly these arguments; any change will be held again. If his message asks for a change, make the changed call and let it be held.\n" +
        approved.map((a) => `- ${a.name} ${JSON.stringify(a.input)}`).join("\n"),
    };
  }

  clear() { this.pending = []; }
}

/** Single-user app: one gate, alongside the one conversation history. */
export const safetyGate = new SafetyGate();
