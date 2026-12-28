/**
 * Send iMessage / SMS via the Gideon.app helper bundle. The helper has a
 * stable bundle identity so macOS can grant Automation access to Messages
 * once and remember it.
 */
import type { LocalToolSpec } from "./index.js";
import { callHelper, translatePermissionError, helperExists, MISSING_HINT } from "./helper.js";

export const SEND_IMESSAGE_SPEC: LocalToolSpec = {
  name: "send_imessage",
  description:
    "Send an iMessage or SMS to a phone number or email handle via the macOS " +
    "Messages app. 'service' defaults to iMessage (blue) — use 'SMS' only when " +
    "the recipient doesn't have iMessage. Destructive: Ris must verbally " +
    "confirm (yes/confirm) BEFORE this is called. Read back recipient + full " +
    "body first so he can catch mishearings.",
  input_schema: {
    type: "object",
    properties: {
      to: {
        type: "string",
        description: "Recipient phone number (E.164 preferred, e.g. +15551234567) or email handle.",
      },
      body: {
        type: "string",
        description: "Message text. Keep natural — sent as Ris.",
      },
      service: {
        type: "string",
        enum: ["iMessage", "SMS"],
        description: "Which service to send over. Default iMessage.",
      },
    },
    required: ["to", "body"],
  },
};

export async function sendImessage(input: Record<string, unknown>): Promise<string> {
  const to = String(input.to ?? "").trim();
  const body = String(input.body ?? "");
  const service = (String(input.service ?? "iMessage").toLowerCase() === "sms") ? "SMS" : "iMessage";

  if (!to) return JSON.stringify({ error: "`to` (phone or email) is required" });
  if (!body) return JSON.stringify({ error: "`body` is required" });
  if (!helperExists()) return JSON.stringify({ error: MISSING_HINT });

  try {
    const result = await callHelper(["send-imessage", to, body, service]);
    if (result.toLowerCase().startsWith("error")) {
      return JSON.stringify({ error: result });
    }
    return JSON.stringify({ ok: true, to, service, bodyLength: body.length });
  } catch (err) {
    const msg = (err as Error).message || "";
    if (/can'?t get|doesn'?t understand|invalid buddy/i.test(msg)) {
      return JSON.stringify({
        error: `Messages couldn't find a ${service} conversation for "${to}". Try the other service (iMessage vs SMS), or verify the number/email.`,
        raw: msg,
      });
    }
    return JSON.stringify({ error: translatePermissionError(err, "messages") });
  }
}
