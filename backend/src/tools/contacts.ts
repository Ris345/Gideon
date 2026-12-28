/**
 * Contacts lookup via the Gideon.app helper bundle. The helper has a
 * stable bundle identity so macOS can grant Contacts access to it once
 * and remember it, rather than re-prompting Node every run.
 */
import type { LocalToolSpec } from "./index.js";
import { callHelper, translatePermissionError, helperExists, MISSING_HINT } from "./helper.js";

export const LOOKUP_CONTACT_SPEC: LocalToolSpec = {
  name: "lookup_contact",
  description:
    "Search Ris's macOS Contacts for people matching a name fragment. Returns " +
    "{count, matches:[{name, phones:[], emails:[]}, ...]}. Case-insensitive, " +
    "substring match on full name. If more than one person matches, read the " +
    "options back to Ris and ask which before calling send_imessage. If exactly " +
    "one matches, proceed to the normal 'confirm the send' step with that " +
    "person's number.",
  input_schema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Name fragment, e.g. 'Mom', 'Josh'" },
    },
    required: ["query"],
  },
};

export async function lookupContact(input: Record<string, unknown>): Promise<string> {
  const query = String(input.query ?? "").trim();
  if (!query) return JSON.stringify({ error: "`query` is required" });
  if (!helperExists()) return JSON.stringify({ error: MISSING_HINT });

  let raw: string;
  try {
    raw = await callHelper(["lookup-contact", query]);
  } catch (err) {
    return JSON.stringify({ error: translatePermissionError(err, "contacts") });
  }

  const people = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, phonesRaw, emailsRaw] = line.split("\t");
      const phones = (phonesRaw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const emails = (emailsRaw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      return { name: name ?? "", phones, emails };
    });

  if (people.length === 0) {
    return JSON.stringify({
      count: 0,
      matches: [],
      note: `No contacts matched "${query}". If you expected a match, try a shorter fragment or confirm the person is in Ris's Contacts.`,
    });
  }
  return JSON.stringify({ count: people.length, matches: people });
}
