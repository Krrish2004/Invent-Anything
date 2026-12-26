import { readFile, stat } from "node:fs/promises";

import type { DiffRun } from "../domain/invention/inventionDiff.js";
import {
  GOLDEN_MAX_BYTES,
  exitCodePath,
  expectedPath,
  expectedRun,
  parseExitCode,
  type GoldenProblem,
} from "../domain/invention/inventionDiffGolden.js";
import { err, ok, type Result } from "../domain/result.js";

/** An exit code file holds one short number; a larger file is refused without being read. */
const EXIT_FILE_MAX_BYTES = 1024;

/** What golden mode compares the subject with: the expected run of every case of a corpus. */
export interface Expectations {
  /** The expected run of each case, by corpus file. */
  readonly runs: ReadonlyMap<string, DiffRun>;
  /** The golden files that were read: every expected file and each exit code file that exists, in case order. */
  readonly files: readonly string[];
}

/** The text of a golden file, or why there is none. */
type GoldenRead =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "missing" | "unreadable" | "large" };

const EXPECTED_FILE_PROBLEM = {
  missing: "is missing",
  unreadable: "cannot be read",
  large: `is larger than ${GOLDEN_MAX_BYTES} bytes`,
} as const;

const errorCode = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : "UNKNOWN";

/** Read one golden file as UTF-8. Its size is taken with stat first, so a file over the limit is never loaded. Never rejects. */
const readGolden = async (
  path: string,
  maxBytes: number,
): Promise<GoldenRead> => {
  try {
    const info = await stat(path);
    if (!info.isFile()) return { kind: "unreadable" };
    if (info.size > maxBytes) return { kind: "large" };
    return { kind: "text", text: await readFile(path, "utf8") };
  } catch (cause) {
    return { kind: errorCode(cause) === "ENOENT" ? "missing" : "unreadable" };
  }
};

/** The expected stdout of a case, or why its expected file cannot be used. */
const expectedStdout = async (
  path: string,
): Promise<Result<string, string>> => {
  const read = await readGolden(path, GOLDEN_MAX_BYTES);
  return read.kind === "text"
    ? ok(read.text)
    : err(`the expected file ${path} ${EXPECTED_FILE_PROBLEM[read.kind]}`);
};

/** The expected exit code of a case, `null` when it has no exit code file, or why that file cannot be used. */
const expectedCode = async (
  path: string,
): Promise<Result<number | null, string>> => {
  const read = await readGolden(path, EXIT_FILE_MAX_BYTES);
  if (read.kind === "missing") return ok(null);
  if (read.kind === "unreadable") return err(`${path} cannot be read`);
  // A file over the limit is not one number: it is refused unread, in the words for bad content.
  const code = parseExitCode(read.kind === "text" ? read.text : "");
  return code.ok ? code : err(`${path} ${code.error}`);
};

interface CaseExpectation {
  readonly run: DiffRun;
  readonly files: readonly string[];
}

/** The expected run of one case and the golden files it was read from, or the first reason they cannot be used. */
const readCase = async (
  file: string,
  suffix: string,
): Promise<Result<CaseExpectation, string>> => {
  const stdoutPath = expectedPath(file, suffix);
  const stdout = await expectedStdout(stdoutPath);
  if (!stdout.ok) return stdout;
  const codePath = exitCodePath(file);
  const code = await expectedCode(codePath);
  if (!code.ok) return code;
  return ok({
    run: expectedRun(stdout.value, code.value ?? 0),
    files: code.value === null ? [stdoutPath] : [stdoutPath, codePath],
  });
};

/**
 * Read the expected run of every case from its golden files: `<file><suffix>` holds the expected
 * stdout, and `<file>.exit`, when it exists, the expected exit code (0 without it). Paths are
 * relative to the current directory, as `corpusFiles` gives them. The error lists every case whose
 * golden files cannot be used, one reason for each, in case order. Never rejects.
 */
export const readExpectations = async (
  files: readonly string[],
  suffix: string,
): Promise<Result<Expectations, readonly GoldenProblem[]>> => {
  const runs = new Map<string, DiffRun>();
  const read: string[] = [];
  const problems: GoldenProblem[] = [];
  for (const file of files) {
    const expectation = await readCase(file, suffix);
    if (expectation.ok) {
      runs.set(file, expectation.value.run);
      read.push(...expectation.value.files);
    } else {
      problems.push({ file, reason: expectation.error });
    }
  }
  return problems.length === 0 ? ok({ runs, files: read }) : err(problems);
};
