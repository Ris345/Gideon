/**
 * Shared helpers for macOS-only tools. Centralizes the execFile wrapper so we
 * never fall into shell-injection territory, and standardizes error shape so
 * tool handlers can return a predictable string to the LLM.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const pExecFile = promisify(execFile);

export interface RunOpts {
  timeoutMs?: number;
  /** Max output chars to return to the model (stdout + stderr combined). */
  maxChars?: number;
  /** Optional stdin to pipe to the child (used by osascript -). */
  stdin?: string;
}

/**
 * Run a binary with explicit argv (no shell). Returns stdout on success,
 * throws Error with a short message on nonzero exit / timeout.
 */
export async function run(bin: string, args: string[], opts: RunOpts = {}): Promise<string> {
  const timeout = opts.timeoutMs ?? 8_000;
  const maxBytes = (opts.maxChars ?? 4000) * 2;
  try {
    const child = pExecFile(bin, args, { timeout, maxBuffer: 10 * 1024 * 1024 });
    if (opts.stdin !== undefined) {
      const proc = (child as unknown as { child: { stdin: NodeJS.WritableStream } }).child;
      proc.stdin.end(opts.stdin);
    }
    const { stdout } = await child;
    return clamp(stdout.toString(), maxBytes);
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: Buffer | string; signal?: string };
    const stderr = typeof e.stderr === "string" ? e.stderr : e.stderr?.toString() ?? "";
    const msg = stderr.trim() || e.message || "command failed";
    throw new Error(clamp(msg, 400));
  }
}

/** osascript convenience: pass the whole script via stdin so quoting is safe. */
export function osa(script: string, opts: RunOpts = {}): Promise<string> {
  return run("osascript", ["-"], { ...opts, stdin: script });
}

function clamp(s: string, maxBytes: number): string {
  if (Buffer.byteLength(s) <= maxBytes) return s.trim();
  return s.slice(0, maxBytes).trim() + `\n…[truncated to ${maxBytes} bytes]`;
}

export function toolOk<T>(payload: T): string {
  return JSON.stringify({ ok: true, ...(typeof payload === "object" && payload !== null ? payload : { result: payload }) });
}

export function toolErr(message: string): string {
  return JSON.stringify({ error: message });
}
