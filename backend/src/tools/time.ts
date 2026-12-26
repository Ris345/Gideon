import type { LocalToolSpec } from "./index.js";

export const GET_CURRENT_TIME_SPEC: LocalToolSpec = {
  name: "get_current_time",
  description:
    "Returns the current real-world date and time. Call this whenever the user asks what day, date, time, or year it is, or when the current moment is relevant to the answer (scheduling, how long ago something was, etc.). Do not guess the time; always call this tool.",
  input_schema: {
    type: "object",
    properties: {
      timezone: {
        type: "string",
        description:
          "Optional IANA timezone like 'America/New_York' or 'Asia/Tokyo'. Omit to use the server's local timezone.",
      },
    },
  },
};

export function getCurrentTime(input: Record<string, unknown>): string {
  const now = new Date();
  const tz = typeof input.timezone === "string" && input.timezone.trim() ? input.timezone : undefined;
  let human: string;
  try {
    human = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    }).format(now);
  } catch {
    human = now.toString();
  }
  return JSON.stringify({ iso: now.toISOString(), human, timezone: tz ?? "server-local" });
}
