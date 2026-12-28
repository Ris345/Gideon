/**
 * Launch the Gideon.app helper through LaunchServices (`open -W -a`) so
 * macOS attributes it as its own responsible process for TCC purposes.
 * Direct Mach-O exec would make the terminal the responsible process, and
 * grants would attach to the terminal, not to Gideon — exactly what we hit
 * with the earlier AppleScript approach.
 *
 * `open` doesn't pipe stdout back to us, so the helper writes its result
 * to a temp file (--out <path>) and we read it after the launch returns.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { existsSync, readFileSync, unlinkSync, mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

const run = promisify(execFile);

const BUNDLE_PATH = resolve(process.cwd(), "..", "Gideon.app");

export function helperExists(): boolean {
  return existsSync(BUNDLE_PATH);
}

export const MISSING_HINT =
  "Gideon helper app not built. Run `npm run build-helper` from the repo root to compile it.";

export async function callHelper(args: string[], timeoutMs = 20_000): Promise<string> {
  if (!helperExists()) throw new Error(MISSING_HINT);

  const outDir = mkdtempSync(resolve(tmpdir(), "gideon-helper-"));
  const outPath = resolve(outDir, `${randomUUID()}.out`);

  const openArgs = [
    "-W",             // wait for the app to exit
    "-n",             // force a fresh process even if Gideon is already open
    "-a", BUNDLE_PATH,
    "--args", "--out", outPath, ...args,
  ];

  try {
    await run("/usr/bin/open", openArgs, { timeout: timeoutMs });
  } catch (err) {
    if (existsSync(outPath)) {
      // Helper exited non-zero but may still have written an error message.
      const body = readFileSync(outPath, "utf8").trim();
      cleanup(outPath, outDir);
      if (body) throw new Error(body);
    } else {
      cleanup(outPath, outDir);
    }
    throw err;
  }

  if (!existsSync(outPath)) {
    cleanup(outPath, outDir);
    throw new Error("helper did not produce output (did the app crash?)");
  }
  const body = readFileSync(outPath, "utf8").trim();
  cleanup(outPath, outDir);
  if (body.toLowerCase().startsWith("error:")) throw new Error(body);
  return body;
}

function cleanup(file: string, dir: string) {
  try { unlinkSync(file); } catch {}
  try { rmdirSync(dir); } catch {}
}

const PERMISSION_HINT_MESSAGES =
  "Gideon.app needs macOS Automation access to Messages. On the next run, a " +
  "prompt should appear asking 'Gideon wants to control Messages' — approve it. " +
  "If the prompt doesn't appear: System Settings → Privacy & Security → Automation → " +
  "find Gideon → check Messages. If Gideon isn't listed yet, run " +
  "`tccutil reset AppleEvents com.gideon.helper` from a terminal and retry.";

const PERMISSION_HINT_CONTACTS =
  "Gideon.app needs macOS access to Contacts. System Settings → Privacy & Security → " +
  "Contacts → enable 'Gideon'. If 'Gideon' isn't listed, run `tccutil reset Contacts " +
  "com.gideon.helper` and retry so macOS re-prompts.";

export function translatePermissionError(err: unknown, kind: "messages" | "contacts"): string {
  const msg = (err as Error).message || String(err);
  if (/1743|not authori[sz]ed|not allowed|declined/i.test(msg)) {
    return kind === "messages" ? PERMISSION_HINT_MESSAGES : PERMISSION_HINT_CONTACTS;
  }
  return msg;
}
