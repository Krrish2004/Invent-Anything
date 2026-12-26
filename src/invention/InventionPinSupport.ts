import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const MAX_BUFFER = 8 * 1024 * 1024;
const ABSENT = new Set(["ENOENT", "ENOTDIR"]);

/** The sha256 hex digest of the text. */
export const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const codeOf = (cause: unknown): string | number | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? (cause.code as string | number)
    : undefined;

/** A workspace file's text, or null when it does not exist; other failures throw. */
export const readIfPresent = async (
  workspace: string,
  name: string,
): Promise<string | null> => {
  try {
    return await readFile(join(workspace, name), "utf8");
  } catch (cause: unknown) {
    const code = codeOf(cause);
    if (typeof code === "string" && ABSENT.has(code)) return null;
    throw cause;
  }
};

/** What running a program gave: its output, that it is missing, or that it failed. */
export type CommandRun =
  | { readonly kind: "ran"; readonly output: string }
  | { readonly kind: "missing" }
  | { readonly kind: "failed"; readonly output: string; readonly why: string };

const textOf = (value: unknown): string =>
  typeof value === "string" ? value : "";

/** Run a program with no shell and a timeout; a missing program or a bad exit is a value, not a throw. */
export const runProgram = async (
  file: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly timeoutMs: number },
): Promise<CommandRun> => {
  try {
    const { stdout, stderr } = await run(file, [...args], {
      ...(options.cwd !== undefined && { cwd: options.cwd }),
      timeout: options.timeoutMs,
      maxBuffer: MAX_BUFFER,
      encoding: "utf8",
    });
    return { kind: "ran", output: `${stdout}${stderr}`.trim() };
  } catch (cause: unknown) {
    const code = codeOf(cause);
    if (code === "ENOENT") return { kind: "missing" };
    const fields = cause as { stdout?: unknown; stderr?: unknown };
    const output = `${textOf(fields.stdout)}${textOf(fields.stderr)}`.trim();
    const timedOut =
      typeof cause === "object" &&
      cause !== null &&
      "killed" in cause &&
      cause.killed === true;
    const why = timedOut
      ? `timed out after ${options.timeoutMs} ms`
      : `exited with ${String(code)}`;
    return { kind: "failed", output, why };
  }
};

/** A package or image name safe to pass as one argument: it cannot be read as an option. */
export const isPlainName = (name: string): boolean =>
  /^[A-Za-z0-9][A-Za-z0-9+._:@/-]*$/u.test(name);
