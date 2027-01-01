/**
 * Prompt caching: repeated prefixes cost ~10% of the normal input price for
 * 5 minutes after last use (the first write costs 25% extra). The API caches in
 * the order tools → system → messages, and any change makes everything after it
 * full price. So requests are laid out from most to least stable:
 *   tools + persona | past conversation | this turn's context + message | tool steps
 */
import type { ContentBlockParam, MessageParam, TextBlockParam } from "@anthropic-ai/sdk/resources/messages.js";

const CACHE = { type: "ephemeral" } as const;

/** The system prompt, cached together with the tool list. Must never vary per turn. */
export function cachedSystem(stable: string): TextBlockParam[] {
  return [{ type: "text", text: stable, cache_control: CACHE }];
}

/**
 * Past turns (cached) followed by the current one. Everything that varies per
 * turn goes in the current message, after the cached part, and is not stored.
 */
export function buildTurnMessages(
  past: Array<{ role: "user" | "assistant"; content: string }>,
  current: { text: string; context?: string; image?: string },
): MessageParam[] {
  const content: ContentBlockParam[] = [];
  const context = current.context?.trim();
  if (context) content.push({ type: "text", text: `<turn_context>\n${context}\n</turn_context>` });
  if (current.image) {
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: current.image } });
  }
  content.push({ type: "text", text: current.text });
  return [
    ...cachedMessages(past.map((t) => ({ role: t.role, content: t.content }))),
    { role: "user", content },
  ];
}

/** Marks the newest message, so the next tool step re-reads this one from cache. */
export function cachedMessages(messages: MessageParam[]): MessageParam[] {
  const last = messages[messages.length - 1];
  if (!last) return messages;
  const content = typeof last.content === "string"
    ? [{ type: "text" as const, text: last.content }]
    : [...last.content];
  const end = content.length - 1;
  if (end < 0) return messages;
  content[end] = { ...content[end], cache_control: CACHE } as (typeof content)[number];
  return [...messages.slice(0, -1), { ...last, content } as MessageParam];
}
