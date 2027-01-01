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

import { LIST_WINDOWS_SPEC, LOOK_AT_SCREEN_SPEC, LOOK_AT_WINDOW_SPEC, listWindows, lookAtScreen, lookAtWindow } from "./screen.js";
import { LIST_OPEN_PDFS_SPEC, READ_PDF_SPEC, listOpenPdfs, readPdf } from "./pdf.js";
import { MAKE_PLAN_SPEC, makePlan } from "../strategy.js";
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
import {
  openApp, focusApp, listRunningApps, quitApp,
  OPEN_APP_SPEC, FOCUS_APP_SPEC, LIST_RUNNING_APPS_SPEC, QUIT_APP_SPEC,
} from "./apps.js";
import {
  getVolume, setVolume, setMute, getClipboard, setClipboard, notify, screenshotToClipboard,
  GET_VOLUME_SPEC, SET_VOLUME_SPEC, SET_MUTE_SPEC, GET_CLIPBOARD_SPEC, SET_CLIPBOARD_SPEC,
  NOTIFY_SPEC, SCREENSHOT_TO_CLIPBOARD_SPEC,
} from "./system.js";
import {
  musicPlay, musicPause, musicNext, musicPrevious, musicNowPlaying,
  finderReveal, safariOpenUrl, safariListTabs, mailCountUnread,
  MUSIC_PLAY_SPEC, MUSIC_PAUSE_SPEC, MUSIC_NEXT_SPEC, MUSIC_PREVIOUS_SPEC, MUSIC_NOW_PLAYING_SPEC,
  FINDER_REVEAL_SPEC, SAFARI_OPEN_URL_SPEC, SAFARI_LIST_TABS_SPEC, MAIL_COUNT_UNREAD_SPEC,
} from "./applescript_apps.js";
import {
  readFileTool, listDir, searchFiles,
  READ_FILE_SPEC, LIST_DIR_SPEC, SEARCH_FILES_SPEC,
} from "./fs_read.js";
import {
  moveFile, copyFile, createDir,
  MOVE_FILE_SPEC, COPY_FILE_SPEC, CREATE_DIR_SPEC,
} from "./fs_write.js";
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
  make_plan: makePlan,
  list_open_pdfs: listOpenPdfs,
  read_pdf: readPdf,
  list_windows: listWindows,
  look_at_window: lookAtWindow,
  look_at_screen: lookAtScreen,
  // mac apps
  open_app: openApp,
  focus_app: focusApp,
  list_running_apps: listRunningApps,
  quit_app: quitApp,
  // mac system
  get_volume: getVolume,
  set_volume: setVolume,
  set_mute: setMute,
  get_clipboard: getClipboard,
  set_clipboard: setClipboard,
  notify: notify,
  screenshot_to_clipboard: screenshotToClipboard,
  // applescript per-app
  music_play: musicPlay,
  music_pause: musicPause,
  music_next: musicNext,
  music_previous: musicPrevious,
  music_now_playing: musicNowPlaying,
  finder_reveal: finderReveal,
  safari_open_url: safariOpenUrl,
  safari_list_tabs: safariListTabs,
  mail_count_unread: mailCountUnread,
  // read-only filesystem
  read_file: readFileTool,
  list_dir: listDir,
  search_files: searchFiles,
  // filesystem writes (SAFETY_HOLD on move/copy, free on create_dir)
  move_file: moveFile,
  copy_file: copyFile,
  create_dir: createDir,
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
  MAKE_PLAN_SPEC,
  LIST_OPEN_PDFS_SPEC, READ_PDF_SPEC,
  LIST_WINDOWS_SPEC, LOOK_AT_WINDOW_SPEC, LOOK_AT_SCREEN_SPEC,
  // mac apps
  OPEN_APP_SPEC, FOCUS_APP_SPEC, LIST_RUNNING_APPS_SPEC, QUIT_APP_SPEC,
  // mac system
  GET_VOLUME_SPEC, SET_VOLUME_SPEC, SET_MUTE_SPEC,
  GET_CLIPBOARD_SPEC, SET_CLIPBOARD_SPEC, NOTIFY_SPEC, SCREENSHOT_TO_CLIPBOARD_SPEC,
  // applescript per-app
  MUSIC_PLAY_SPEC, MUSIC_PAUSE_SPEC, MUSIC_NEXT_SPEC, MUSIC_PREVIOUS_SPEC, MUSIC_NOW_PLAYING_SPEC,
  FINDER_REVEAL_SPEC, SAFARI_OPEN_URL_SPEC, SAFARI_LIST_TABS_SPEC, MAIL_COUNT_UNREAD_SPEC,
  // read-only filesystem
  READ_FILE_SPEC, LIST_DIR_SPEC, SEARCH_FILES_SPEC,
  // filesystem writes
  MOVE_FILE_SPEC, COPY_FILE_SPEC, CREATE_DIR_SPEC,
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
