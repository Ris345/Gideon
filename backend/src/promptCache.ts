/**
 * Prompt caching: repeated prefixes cost ~10% of the normal input price for
 * 5 minutes after last use (the first write costs 25% extra). The API caches in
 * the order tools → system → messages, so stable text must come first.
 */
import type { MessageParam, TextBlockParam } from "@anthropic-ai/sdk/resources/messages.js";

const CACHE = { type: "ephemeral" } as const;

/** `stable` is cached together with the tool list; `dynamic` may change per turn. */
export function cachedSystem(stable: string, dynamic = ""): TextBlockParam[] {
  const blocks: TextBlockParam[] = [{ type: "text", text: stable, cache_control: CACHE }];
  if (dynamic.trim()) blocks.push({ type: "text", text: dynamic.trim() });
  return blocks;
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
