/**
 * Read-only filesystem tools. Gideon can look at files anywhere under Ris's
 * home dir, but cannot create, modify, or delete anything. System paths
 * (/etc, /var, /private, /System, /Library outside ~/Library) are off-limits
 * too — not for secrecy, just to keep the surface tight.
 */

import { readFile, readdir, stat } from "node:fs/promises";
import { resolve, isAbsolute, extname, basename } from "node:path";
import { homedir } from "node:os";
import { run, toolOk, toolErr } from "./mac_helper.js";
import type { LocalToolSpec } from "./index.js";

const HOME = homedir();
const MAX_FILE_BYTES = 128 * 1024;

/** Expand ~, resolve to absolute, and enforce "inside the user's home" policy. */
export function resolveAndCheck(input: string): string | null {
  if (!input) return null;
  const expanded = input.startsWith("~")
    ? resolve(HOME, input.slice(input.startsWith("~/") ? 2 : 1))
    : isAbsolute(input)
    ? input
    : resolve(HOME, input);
  const normalized = resolve(expanded);
  if (!normalized.startsWith(HOME + "/") && normalized !== HOME) return null;
  return normalized;
}

export const READ_FILE_SPEC: LocalToolSpec = {
  name: "read_file",
  description:
    "Read a text file from Ris's home directory. Max ~128KB; larger files are truncated. Returns {path, bytes, content}. Binary files are rejected — use list_dir to confirm it's text first.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};
export async function readFileTool(input: Record<string, unknown>): Promise<string> {
  const req = String(input.path ?? "");
  const p = resolveAndCheck(req);
  if (!p) return toolErr(`path ${req} is outside Ris's home directory`);
  try {
    const st = await stat(p);
    if (st.isDirectory()) return toolErr(`${p} is a directory — use list_dir`);
    const data = await readFile(p);
    // Reject obvious binaries by sniffing for null bytes in the first 2KB.
    const head = data.subarray(0, 2048);
    for (let i = 0; i < head.length; i++) if (head[i] === 0) return toolErr("binary file — refusing to read");
    const truncated = data.byteLength > MAX_FILE_BYTES;
    const content = data.subarray(0, MAX_FILE_BYTES).toString("utf8");
    return toolOk({ path: p, bytes: st.size, truncated, content });
  } catch (err) { return toolErr((err as Error).message); }
}

export const LIST_DIR_SPEC: LocalToolSpec = {
  name: "list_dir",
  description:
    "List entries in a directory under Ris's home. Returns names + sizes + file/dir markers. Hidden files (starting with '.') are included.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};
export async function listDir(input: Record<string, unknown>): Promise<string> {
  const req = String(input.path ?? "");
  const p = resolveAndCheck(req);
  if (!p) return toolErr(`path ${req} is outside Ris's home directory`);
  try {
    const names = await readdir(p);
    const entries = await Promise.all(
      names.slice(0, 500).map(async (n) => {
        try {
          const s = await stat(resolve(p, n));
          return { name: n, kind: s.isDirectory() ? "dir" : "file", size: s.size };
        } catch { return { name: n, kind: "unknown" }; }
      }),
    );
    return toolOk({ path: p, count: names.length, entries });
  } catch (err) { return toolErr((err as Error).message); }
}

export const SEARCH_FILES_SPEC: LocalToolSpec = {
  name: "search_files",
  description:
    "Find files by name under Ris's home. Uses macOS Spotlight (mdfind) — fast and respects user indexing. Returns up to 50 matches. Use for 'find my resume', 'where's that invoice from Amazon'.",
  input_schema: {
    type: "object",
    properties: {
      query: { type: "string", description: "Spotlight query — plain words match filename and content; use kind:pdf, name:*.pdf etc. for precision." },
      dir: { type: "string", description: "Optional subdirectory to constrain the search (relative to home or absolute under home)." },
    },
    required: ["query"],
  },
};
export async function searchFiles(input: Record<string, unknown>): Promise<string> {
  const q = String(input.query ?? "").trim();
  if (!q) return toolErr("query required");
  const scope = input.dir ? resolveAndCheck(String(input.dir)) : HOME;
  if (!scope) return toolErr("dir is outside Ris's home directory");
  try {
    const out = await run("mdfind", ["-onlyin", scope, q], { timeoutMs: 15_000 });
    const hits = out.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 50);
    return toolOk({
      query: q,
      scope,
      count: hits.length,
      hits: hits.map((h) => ({ path: h, name: basename(h), ext: extname(h) })),
    });
  } catch (err) { return toolErr((err as Error).message); }
}
