/**
 * Chrome tab tools. Delegates to the Gideon Chrome extension via the
 * long-poll bridge in ../chrome-bridge.ts. The extension runs inside the
 * user's actual Chrome, so this works on their real tabs with zero
 * macOS TCC permission handling.
 *
 * Tab identity: we use the stable chrome.tabs `id` (not index) so closes
 * and activations don't break when tabs reorder.
 */
import type { LocalToolSpec } from "./index.js";
import { enqueueCommand } from "../chrome-bridge.js";

export const CHROME_LIST_TABS_SPEC: LocalToolSpec = {
  name: "chrome_list_tabs",
  description:
    "List every open tab across every Chrome window on the user's Mac. Returns " +
    "{count, tabs:[{windowId, tabId, tabIndex, title, url, active, pinned}, ...]}. " +
    "Use tabId (stable id) when calling chrome_close_tab / chrome_activate_tab. " +
    "If this returns an error about the extension, tell Ris to load the Gideon " +
    "extension in chrome://extensions.",
  input_schema: { type: "object", properties: {}, required: [] },
};

export async function chromeListTabs(): Promise<string> {
  try {
    const result = await enqueueCommand({ type: "list" });
    return JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message, count: 0, tabs: [] });
  }
}

export const CHROME_CLOSE_TAB_SPEC: LocalToolSpec = {
  name: "chrome_close_tab",
  description:
    "Close a single Chrome tab by its tabId (from chrome_list_tabs). Reversible " +
    "via Cmd+Shift+T. To close several tabs, call once per tab — order doesn't " +
    "matter because tabId is stable (unlike tabIndex).",
  input_schema: {
    type: "object",
    properties: {
      tabId: { type: "number", description: "Stable chrome.tabs id (from chrome_list_tabs)" },
    },
    required: ["tabId"],
  },
};

export async function chromeCloseTab(input: Record<string, unknown>): Promise<string> {
  const tabId = Number(input.tabId);
  if (!Number.isFinite(tabId) || tabId < 1) {
    return JSON.stringify({ error: "tabId must be a positive integer from chrome_list_tabs" });
  }
  try {
    const result = await enqueueCommand({ type: "close", tabId });
    return JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}

export const CHROME_ACTIVATE_TAB_SPEC: LocalToolSpec = {
  name: "chrome_activate_tab",
  description:
    "Focus a specific Chrome tab — brings the tab to the front within its window " +
    "and focuses that window. Use when Ris asks to 'switch to' a tab he already " +
    "has open.",
  input_schema: {
    type: "object",
    properties: {
      windowId: { type: "number", description: "chrome.windows id (from chrome_list_tabs)" },
      tabId: { type: "number", description: "chrome.tabs id (from chrome_list_tabs)" },
    },
    required: ["windowId", "tabId"],
  },
};

export async function chromeActivateTab(input: Record<string, unknown>): Promise<string> {
  const windowId = Number(input.windowId);
  const tabId = Number(input.tabId);
  if (!Number.isFinite(windowId) || !Number.isFinite(tabId)) {
    return JSON.stringify({ error: "windowId and tabId must be numbers from chrome_list_tabs" });
  }
  try {
    const result = await enqueueCommand({ type: "activate", windowId, tabId });
    return JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}

export const CHROME_NEW_TAB_SPEC: LocalToolSpec = {
  name: "chrome_new_tab",
  description:
    "Open a new tab in the frontmost Chrome window at the given URL. Use for " +
    "'open <site> for me'. For YouTube playback prefer mcp__playwright__ with " +
    "the Piped recipe to avoid ads.",
  input_schema: {
    type: "object",
    properties: {
      url: { type: "string", description: "Full URL including scheme (https://...)" },
    },
    required: ["url"],
  },
};

export async function chromeNewTab(input: Record<string, unknown>): Promise<string> {
  const url = String(input.url ?? "").trim();
  if (!/^https?:\/\//i.test(url)) {
    return JSON.stringify({ error: "url must start with http:// or https://" });
  }
  try {
    const result = await enqueueCommand({ type: "new_tab", url });
    return JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}

const VALID_COLORS = new Set([
  "grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange",
]);

export const CHROME_GROUP_TABS_SPEC: LocalToolSpec = {
  name: "chrome_group_tabs",
  description:
    "Group several tabs together in Chrome's native tab-group UI. Pass the " +
    "tabIds from chrome_list_tabs and optionally a title and color. All tabIds " +
    "must be in the same window. Use this to organize: cluster all docs, all " +
    "YouTube, all work, etc.",
  input_schema: {
    type: "object",
    properties: {
      tabIds: { type: "array", items: { type: "number" }, description: "tabIds to group (from chrome_list_tabs)" },
      title: { type: "string", description: "Optional group label, e.g. 'Docs', 'Research', 'Shopping'" },
      color: { type: "string", description: "Optional group color: grey, blue, red, yellow, green, pink, purple, cyan, orange" },
      windowId: { type: "number", description: "Optional window to group in; defaults to the window of the first tabId" },
    },
    required: ["tabIds"],
  },
};

export async function chromeGroupTabs(input: Record<string, unknown>): Promise<string> {
  const rawIds = input.tabIds;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return JSON.stringify({ error: "tabIds must be a non-empty array of numbers from chrome_list_tabs" });
  }
  const tabIds = rawIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  if (tabIds.length === 0) {
    return JSON.stringify({ error: "tabIds contained no valid ids" });
  }
  const color = typeof input.color === "string" ? input.color.toLowerCase() : undefined;
  if (color && !VALID_COLORS.has(color)) {
    return JSON.stringify({ error: `color must be one of ${[...VALID_COLORS].join(", ")}` });
  }
  const title = typeof input.title === "string" ? input.title : undefined;
  const windowId = Number.isFinite(input.windowId) ? Number(input.windowId) : undefined;
  try {
    const result = await enqueueCommand({ type: "group", tabIds, windowId, title, color });
    return JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}

export const CHROME_UNGROUP_TABS_SPEC: LocalToolSpec = {
  name: "chrome_ungroup_tabs",
  description:
    "Remove the given tabs from whatever group they're in. Pass the tabIds from " +
    "chrome_list_tabs. Tabs stay open; only the grouping is undone.",
  input_schema: {
    type: "object",
    properties: {
      tabIds: { type: "array", items: { type: "number" }, description: "tabIds to ungroup" },
    },
    required: ["tabIds"],
  },
};

export async function chromeUngroupTabs(input: Record<string, unknown>): Promise<string> {
  const rawIds = input.tabIds;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return JSON.stringify({ error: "tabIds must be a non-empty array of numbers from chrome_list_tabs" });
  }
  const tabIds = rawIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
  try {
    const result = await enqueueCommand({ type: "ungroup", tabIds });
    return JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}
