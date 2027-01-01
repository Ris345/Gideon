/**
 * MCP (Model Context Protocol) client manager.
 *
 * Reads backend/mcp.servers.json, spawns each declared server as a stdio
 * subprocess, lists its tools, and exposes them alongside our local tools.
 * Tool names are namespaced `mcp__<serverName>__<originalName>` so collisions
 * between servers never happen and routing is a simple prefix check.
 *
 * On boot failure of any single server we log + continue — a flaky npm package
 * shouldn't take Gideon down.
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

interface ServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  description?: string;
  /** Glob patterns to allow (e.g. "docs_*", "sheets_*"). If omitted, all tools surface. */
  includeTools?: string[];
  /** Glob patterns to drop even if they match includeTools. */
  excludeTools?: string[];
}
interface McpConfigFile {
  servers?: Record<string, ServerConfig>;
}

interface Registered {
  client: Client;
  serverName: string;
  originalName: string;
}

const CONFIG_PATH = resolve(process.cwd(), "mcp.servers.json");
const toolRegistry = new Map<string, Registered>();
const toolSpecs: Array<{
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
}> = [];
let initialized = false;

const PREFIX = "mcp__";

export async function initMcp(): Promise<void> {
  if (initialized) return;
  initialized = true;
  if (!existsSync(CONFIG_PATH)) {
    console.log(`[mcp] no mcp.servers.json at ${CONFIG_PATH} — skipping`);
    return;
  }
  let cfg: McpConfigFile;
  try { cfg = JSON.parse(readFileSync(CONFIG_PATH, "utf8")); }
  catch (err) { console.error(`[mcp] failed to parse ${CONFIG_PATH}:`, err); return; }

  const servers = cfg.servers ?? {};
  await Promise.all(Object.entries(servers).map(async ([name, server]) => {
    try {
      await spawnServer(name, server);
    } catch (err) {
      console.error(`[mcp] failed to start server "${name}":`, (err as Error).message);
    }
  }));

  console.log(`[mcp] ready — ${toolSpecs.length} tools from ${Object.keys(servers).length} server(s)`);
}

async function spawnServer(serverName: string, s: ServerConfig) {
  // ${BACKEND_DIR} keeps mcp.servers.json portable; other names come from .env.
  const expand = (v: string) => v.replace(/\$\{([A-Z0-9_]+)\}/gi, (_m, name) =>
    name === "BACKEND_DIR" ? process.cwd() : process.env[name] ?? "");
  const expandedEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.env ?? {})) {
    expandedEnv[k] = expand(String(v));
  }
  const transport = new StdioClientTransport({
    command: s.command,
    args: (s.args ?? []).map(expand),
    env: { ...process.env, ...expandedEnv } as Record<string, string>,
    stderr: "pipe",
  });
  const client = new Client({ name: `gideon-${serverName}`, version: "0.0.0" }, { capabilities: {} });

  // Capture the subprocess's stderr so a crash at boot gives us a real
  // error message instead of the cryptic "Connection closed". stderr can
  // arrive after `connect()` throws — we buffer and attach to any thrown
  // error so the catch in initMcp() can surface it.
  const stderrBuf: string[] = [];
  transport.stderr?.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    stderrBuf.push(text);
    // Also echo immediately so operators see crash output as it streams.
    for (const line of text.split("\n")) {
      if (line.trim()) console.error(`[mcp:${serverName}] ${line}`);
    }
  });

  try {
    await client.connect(transport);
  } catch (err) {
    const tail = stderrBuf.join("").trim().split("\n").slice(-5).join(" | ");
    throw new Error(`${(err as Error).message}${tail ? ` — stderr: ${tail}` : ""}`);
  }

  const listed = await client.listTools();
  const matches = (name: string, globs: string[]) =>
    globs.some((g) => new RegExp("^" + g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$").test(name));

  let kept = 0, dropped = 0;
  for (const t of listed.tools) {
    const includeOk = !s.includeTools || matches(t.name, s.includeTools);
    const excludeHit = s.excludeTools && matches(t.name, s.excludeTools);
    if (!includeOk || excludeHit) { dropped++; continue; }
    const wrappedName = `${PREFIX}${serverName}__${t.name}`;
    toolRegistry.set(wrappedName, { client, serverName, originalName: t.name });
    toolSpecs.push({
      name: wrappedName,
      description: `[${serverName}] ${t.description ?? ""}`.trim(),
      input_schema: (t.inputSchema as { type: "object"; properties: Record<string, unknown>; required?: string[] }) ?? {
        type: "object", properties: {},
      },
    });
    kept++;
  }
  console.log(`[mcp] ${serverName}: ${kept} tool(s)` + (dropped ? ` (${dropped} filtered out)` : ""));
  // Dev aid: log the first 20 tool names so you can author includeTools globs.
  if (process.env.MCP_DEBUG_TOOLS === "1" || kept > 15) {
    console.log(`[mcp] ${serverName} tool names:`, listed.tools.slice(0, 40).map((t) => t.name).join(", "));
  }
}

export function getMcpToolSpecs() {
  return toolSpecs;
}

export function isMcpTool(name: string): boolean {
  return name.startsWith(PREFIX);
}

function blockYouTubeInPlaywright(
  toolName: string,
  input: Record<string, unknown>,
): string | null {
  if (toolName !== "mcp__playwright__browser_navigate") return null;
  const url = typeof input.url === "string" ? input.url : "";
  if (!url) return null;
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  const isYT =
    host === "www.youtube.com" ||
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "youtu.be";
  if (!isYT) return null;
  console.log(`[yt-block] refused playwright navigate to ${url}`);
  return (
    `REFUSED: playwright must not open YouTube (it serves unskippable ads to sandbox browsers). ` +
    `Instead: use web_search to find the YouTube URL, then call chrome_new_tab with that URL ` +
    `to open it in Ris's real Chrome.`
  );
}

export async function callMcpTool(name: string, input: Record<string, unknown>): Promise<string> {
  const reg = toolRegistry.get(name);
  if (!reg) return JSON.stringify({ error: `no mcp tool registered: ${name}` });
  // Guard against playwright navigating to YouTube — the sandbox Chromium gets
  // served unskippable ads. Refuse the call with an instruction nudging the
  // orchestrator toward chrome_new_tab + web_search instead.
  const block = blockYouTubeInPlaywright(name, input);
  if (block) return block;
  try {
    const result = await reg.client.callTool({ name: reg.originalName, arguments: input });
    // MCP results come back as an array of content blocks; stringify text blocks.
    const content = Array.isArray(result.content) ? result.content : [];
    const text = content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text)
      .join("\n");
    return text || JSON.stringify(result);
  } catch (err) {
    return JSON.stringify({ error: (err as Error).message });
  }
}
