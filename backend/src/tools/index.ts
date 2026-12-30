/**
 * Tool registry for Gideon.
 *
 * Two kinds:
 *   LOCAL_TOOLS   — defined + executed server-side by us (get_current_time, get_weather, ...)
 *   SERVER_TOOLS  — Anthropic-managed server tools (web_search, computer_use, ...).
 *                   We just declare them; Anthropic runs them internally.
 *
 * `ALL_TOOLS` is what we hand to the Claude messages API.
 * `runTool(name, input)` only knows about LOCAL tools — server tools never
 * surface as tool_use blocks we need to execute.
 */

import { getCurrentTime, GET_CURRENT_TIME_SPEC } from "./time.js";
import { getWeather, GET_WEATHER_SPEC } from "./weather.js";
import {
  chromeListTabs, chromeCloseTab, chromeActivateTab, chromeNewTab,
  chromeGroupTabs, chromeUngroupTabs,
  CHROME_LIST_TABS_SPEC, CHROME_CLOSE_TAB_SPEC, CHROME_ACTIVATE_TAB_SPEC, CHROME_NEW_TAB_SPEC,
  CHROME_GROUP_TABS_SPEC, CHROME_UNGROUP_TABS_SPEC,
} from "./chrome_tabs.js";
import { sendImessage, SEND_IMESSAGE_SPEC } from "./imessage.js";
import { lookupContact, LOOKUP_CONTACT_SPEC } from "./contacts.js";
import { delegateTask, DELEGATE_TASK_SPEC } from "./delegate.js";
import { getMcpToolSpecs, isMcpTool, callMcpTool } from "../mcp/client.js";

export interface LocalToolSpec {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

// Anthropic server tools have free-form shapes keyed by `type`; we pass them opaque.
export type ServerToolSpec = { type: string; name: string; [k: string]: unknown };

type Handler = (input: Record<string, unknown>) => Promise<string> | string;

const handlers: Record<string, Handler> = {
  get_current_time: getCurrentTime,
  get_weather: getWeather,
  chrome_list_tabs: chromeListTabs,
  chrome_close_tab: chromeCloseTab,
  chrome_activate_tab: chromeActivateTab,
  chrome_new_tab: chromeNewTab,
  chrome_group_tabs: chromeGroupTabs,
  chrome_ungroup_tabs: chromeUngroupTabs,
  send_imessage: sendImessage,
  lookup_contact: lookupContact,
  delegate_task: delegateTask,
};

export const LOCAL_TOOLS: LocalToolSpec[] = [
  GET_CURRENT_TIME_SPEC,
  GET_WEATHER_SPEC,
  CHROME_LIST_TABS_SPEC,
  CHROME_CLOSE_TAB_SPEC,
  CHROME_ACTIVATE_TAB_SPEC,
  CHROME_NEW_TAB_SPEC,
  CHROME_GROUP_TABS_SPEC,
  CHROME_UNGROUP_TABS_SPEC,
  SEND_IMESSAGE_SPEC,
  LOOKUP_CONTACT_SPEC,
  DELEGATE_TASK_SPEC,
];

export const SERVER_TOOLS: ServerToolSpec[] = [
  // Anthropic's managed web search — runs the queries for us, no API key needed.
  { type: "web_search_20250305", name: "web_search", max_uses: 5 },
];

// ALL_TOOLS is recomputed each call so late-initializing MCP tools appear
// without restart. Call this when building the Claude messages request.
export function getAllTools(): Array<LocalToolSpec | ServerToolSpec> {
  return [...LOCAL_TOOLS, ...getMcpToolSpecs(), ...SERVER_TOOLS];
}

export async function runTool(name: string, input: Record<string, unknown>): Promise<string> {
  // MCP tools: routed to their originating subprocess by name prefix.
  if (isMcpTool(name)) return callMcpTool(name, input);
  const h = handlers[name];
  if (!h) return JSON.stringify({ error: `unknown local tool: ${name}` });
  try {
    const out = await h(input);
    return typeof out === "string" ? out : JSON.stringify(out);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}
