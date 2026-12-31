/**
 * Narrowly-scoped filesystem WRITES. Everything here operates under $HOME,
 * refuses to overwrite existing targets, and (for move/copy) falls under the
 * SAFETY_HOLD confirmation gate via the matching regex in safety.ts.
 *
 * There is intentionally no delete, no overwrite, no cross-dir recursion.
 * If a user asks Gideon to "move my downloads folder", only the folder
 * itself moves — contents follow because that's how rename works on the
 * same volume, but there's no walk-and-destroy loop in this file.
 */

import { mkdir, rename, stat, cp } from "node:fs/promises";
import { resolve, isAbsolute, dirname } from "node:path";
import { homedir } from "node:os";
import { toolOk, toolErr } from "./mac_helper.js";
import type { LocalToolSpec } from "./index.js";

const HOME = homedir();

// Fragile user-space paths that we refuse to touch even inside $HOME. Breaking
// any of these can lock Ris out of his Mac or corrupt app state.
const PROTECTED_PREFIXES = [
  `${HOME}/Library/Keychains`,
  `${HOME}/Library/Mail`,
  `${HOME}/Library/Messages`,
  `${HOME}/.ssh`,
  `${HOME}/.aws`,
  `${HOME}/.gnupg`,
];

function resolveUnderHome(input: string): string | null {
  if (!input) return null;
  const expanded = input.startsWith("~")
    ? resolve(HOME, input.slice(input.startsWith("~/") ? 2 : 1))
    : isAbsolute(input)
    ? input
    : resolve(HOME, input);
  const normalized = resolve(expanded);
  if (!normalized.startsWith(HOME + "/") && normalized !== HOME) return null;
  if (PROTECTED_PREFIXES.some((p) => normalized === p || normalized.startsWith(p + "/"))) return null;
  return normalized;
}

async function exists(p: string): Promise<boolean> {
  try { await stat(p); return true; } catch { return false; }
}

/* ───────────────── move_file ───────────────── */

export const MOVE_FILE_SPEC: LocalToolSpec = {
  name: "move_file",
  description:
    "Move or rename a file or folder on Ris's Mac. Both source and destination must be under his home directory. REFUSES to overwrite an existing destination (no data loss). Protected app-state paths (Keychains, Mail, Messages, .ssh, .aws, .gnupg) are off-limits. Single item per call — no wildcards. Runs only after verbal confirmation (SAFETY_HOLD).",
  input_schema: {
    type: "object",
    properties: {
      source: { type: "string", description: "Current path of the file/folder (absolute, or ~/...)." },
      destination: { type: "string", description: "New path. Parent dir must already exist (use create_dir first if not)." },
    },
    required: ["source", "destination"],
  },
};

export async function moveFile(input: Record<string, unknown>): Promise<string> {
  const srcRaw = String(input.source ?? "");
  const dstRaw = String(input.destination ?? "");
  const src = resolveUnderHome(srcRaw);
  const dst = resolveUnderHome(dstRaw);
  if (!src) return toolErr(`source ${srcRaw} is outside Ris's home or in a protected path`);
  if (!dst) return toolErr(`destination ${dstRaw} is outside Ris's home or in a protected path`);
  if (src === dst) return toolErr("source and destination are the same path");
  if (!(await exists(src))) return toolErr(`source does not exist: ${src}`);
  if (await exists(dst)) return toolErr(`destination already exists; refusing to overwrite: ${dst}`);
  const dstParent = dirname(dst);
  if (!(await exists(dstParent))) return toolErr(`destination parent dir does not exist: ${dstParent} — use create_dir first`);
  try {
    await rename(src, dst);
    return toolOk({ moved: { from: src, to: dst } });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

/* ───────────────── copy_file ───────────────── */

export const COPY_FILE_SPEC: LocalToolSpec = {
  name: "copy_file",
  description:
    "Copy a file or folder to a new location under Ris's home directory. Source is left untouched. REFUSES to overwrite existing destination. Protected paths are off-limits. For folders, copies recursively. Runs only after verbal confirmation (SAFETY_HOLD).",
  input_schema: {
    type: "object",
    properties: {
      source: { type: "string" },
      destination: { type: "string" },
    },
    required: ["source", "destination"],
  },
};

export async function copyFile(input: Record<string, unknown>): Promise<string> {
  const srcRaw = String(input.source ?? "");
  const dstRaw = String(input.destination ?? "");
  const src = resolveUnderHome(srcRaw);
  const dst = resolveUnderHome(dstRaw);
  if (!src) return toolErr(`source ${srcRaw} is outside Ris's home or in a protected path`);
  if (!dst) return toolErr(`destination ${dstRaw} is outside Ris's home or in a protected path`);
  if (src === dst) return toolErr("source and destination are the same path");
  if (!(await exists(src))) return toolErr(`source does not exist: ${src}`);
  if (await exists(dst)) return toolErr(`destination already exists; refusing to overwrite: ${dst}`);
  const dstParent = dirname(dst);
  if (!(await exists(dstParent))) return toolErr(`destination parent dir does not exist: ${dstParent} — use create_dir first`);
  try {
    await cp(src, dst, { recursive: true, errorOnExist: true, force: false });
    return toolOk({ copied: { from: src, to: dst } });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}

/* ───────────────── create_dir ───────────────── */

export const CREATE_DIR_SPEC: LocalToolSpec = {
  name: "create_dir",
  description:
    "Create a directory under Ris's home. mkdir -p semantics — missing parents are created too. No-op if the dir already exists. Non-destructive; does not trigger a SAFETY_HOLD.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string" } },
    required: ["path"],
  },
};

export async function createDir(input: Record<string, unknown>): Promise<string> {
  const req = String(input.path ?? "");
  const p = resolveUnderHome(req);
  if (!p) return toolErr(`path ${req} is outside Ris's home or in a protected path`);
  try {
    await mkdir(p, { recursive: true });
    return toolOk({ created: p });
  } catch (err) {
    return toolErr((err as Error).message);
  }
}
