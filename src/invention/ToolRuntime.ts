import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";

import type { ToolResourceMeasurement } from "../domain/invention/toolBenchmark.js";
import { safeParseJson } from "../domain/safeJson.js";
import { withOwnedRegularFile } from "../filesystem/OwnedRegularFile.js";
import {
  OwnedCommandFailure,
  runOwnedCommand,
} from "../process/OwnedCommand.js";
import { PrivateRuntimeRoot } from "../process/PrivateRuntimeRoot.js";

const MAX_INPUT_CHARACTERS = 65_536;
const OUTPUT_LIMIT = { stdout: 1024 * 1024, stderr: 64 * 1024 } as const;
const COMPILE_TIMEOUT_MS = 60_000;
const TOOL_TIMEOUT_MS = 10_000;
const GNU_TIME_PATH = "/usr/bin/time";
const GNU_TIME_REPORT_BYTES = 128;

// The runtime executes reviewed tools with local account privileges. This
// environment allowlist avoids inheriting application credentials and Node preload flags.
const systemKeys = ["SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR"] as const;
const compilerKeys = [
  ...systemKeys,
  "PATH",
  "HOME",
  "USERPROFILE",
  "CARGO_HOME",
  "RUSTUP_HOME",
] as const;

const selectedEnvironment = (keys: readonly string[]): NodeJS.ProcessEnv => {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined) environment[key] = value;
  }
  return environment;
};

/** Compile one reviewed Rust source entry with rustc and no Cargo dependencies. */
export const compileRust = async (
  sourcePath: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<void> => {
  const source = resolve(sourcePath);
  const output = resolve(outputPath);
  if (source === output)
    throw new Error("Rust output must differ from the source path.");
  try {
    const result = await runOwnedCommand(
      {
        command: "rustc",
        arguments: [
          "--edition=2021",
          "--crate-name",
          "ia_tool",
          "-O",
          "-C",
          "strip=symbols",
          "-o",
          output,
          source,
        ],
        cwd: dirname(source),
        runId: randomUUID(),
        expectedCommand: null,
        sweepTokenOwnedProcesses: true,
        hostEnvironment: selectedEnvironment(compilerKeys),
      },
      {
        timeoutMs: COMPILE_TIMEOUT_MS,
        diagnosticBytes: OUTPUT_LIMIT,
        acceptNonZeroExit: true,
      },
      { signal },
    );
    if (result.diagnosticTruncated || result.outputIncomplete)
      throw new Error("Rust compiler diagnostics were incomplete.");
    if (result.exitCode !== 0) {
      const detail = result.stderr.text.trim();
      throw new Error(
        `rustc exited with status ${result.exitCode}${detail ? `: ${detail}` : "."}`,
      );
    }
  } catch (cause: unknown) {
    if (
      !(cause instanceof OwnedCommandFailure) &&
      cause instanceof Error &&
      "code" in cause &&
      cause.code === "ENOENT"
    )
      throw new Error(
        "rustc is unavailable. Install Rust and put rustc on PATH.",
        { cause },
      );
    throw cause;
  }
};

interface ToolExecution {
  readonly path: string;
  readonly language: "rust" | "javascript";
  readonly input: string;
  readonly signal?: AbortSignal | undefined;
}

const executeToolCommand = async (
  { path, language, input, signal }: ToolExecution,
  resourceReport?: string,
): Promise<{ output: unknown; elapsed_ms: number }> => {
  if (input.length > MAX_INPUT_CHARACTERS)
    throw new Error(`Tool input exceeds ${MAX_INPUT_CHARACTERS} characters.`);
  if (/[\uD800-\uDFFF]/u.test(input))
    throw new Error(
      "Tool input cannot be encoded as UTF-8 without replacing characters.",
    );
  const executable = resolve(path);
  if (language === "javascript" && extname(executable) !== ".mjs")
    throw new Error("JavaScript tools must use the .mjs extension.");
  const command = language === "rust" ? executable : process.execPath;
  const args = language === "rust" ? [] : ["--", executable];
  const started = performance.now();
  const result = await runOwnedCommand(
    {
      command: resourceReport === undefined ? command : GNU_TIME_PATH,
      arguments:
        resourceReport === undefined
          ? args
          : [
              "--quiet",
              "--format",
              "%U %S %M",
              "--output",
              resourceReport,
              "--",
              command,
              ...args,
            ],
      cwd: dirname(executable),
      runId: randomUUID(),
      expectedCommand: null,
      sweepTokenOwnedProcesses: true,
      hostEnvironment: selectedEnvironment(systemKeys),
    },
    {
      stdin:
        input.length === 0
          ? "closed-pipe"
          : { bytes: Buffer.from(input, "utf8") },
      timeoutMs: TOOL_TIMEOUT_MS,
      diagnosticBytes: OUTPUT_LIMIT,
    },
    { signal },
  );
  if (result.diagnosticTruncated || result.outputIncomplete)
    throw new Error("Tool output was incomplete.");
  if (result.stdout.invalidUtf8)
    throw new Error("Tool stdout is not valid UTF-8.");
  const parsed = safeParseJson(result.stdout.text);
  if (!parsed.ok) throw new Error("Tool stdout must contain one JSON value.");
  return {
    output: parsed.value,
    elapsed_ms: performance.now() - started,
  };
};

/** Execute an already-reviewed binary or module, reading exactly one JSON value. */
export const executeTool = (
  path: string,
  language: ToolExecution["language"],
  input: string,
  signal?: AbortSignal,
): Promise<{ output: unknown; elapsed_ms: number }> =>
  executeToolCommand({ path, language, input, signal });

/** Verify the system timing executable without involving a shell or searching PATH. */
export const gnuTimeUnavailable = async (
  signal?: AbortSignal,
): Promise<string | undefined> => {
  signal?.throwIfAborted();
  if (process.platform !== "linux")
    return "GNU time resource measurements are available only on Linux.";
  try {
    await access(GNU_TIME_PATH, constants.X_OK);
  } catch {
    signal?.throwIfAborted();
    return "GNU time is unavailable at /usr/bin/time.";
  }
  try {
    const result = await runOwnedCommand(
      {
        command: GNU_TIME_PATH,
        arguments: ["--version"],
        runId: randomUUID(),
        hostEnvironment: selectedEnvironment(systemKeys),
      },
      { timeoutMs: 5_000, diagnosticBytes: 4096, acceptNonZeroExit: true },
      { signal },
    );
    if (
      result.exitCode === 0 &&
      /\bGNU [Tt]ime\b/u.test(result.stdout.text.split("\n", 1)[0] ?? "")
    )
      return undefined;
    return "/usr/bin/time did not identify itself as GNU time.";
  } catch (cause) {
    if (
      !(cause instanceof OwnedCommandFailure) ||
      cause.cleanupOwner !== undefined ||
      cause.reason === "cancelled"
    )
      throw cause;
    return "GNU time could not complete its version probe.";
  }
};

const readResourceMeasurement = async (
  path: string,
  signal?: AbortSignal,
): Promise<ToolResourceMeasurement | null> =>
  withOwnedRegularFile(
    path,
    { symlinks: "reject", ...(signal === undefined ? {} : { signal }) },
    async ({ handle, initial }) => {
      if (initial.size > GNU_TIME_REPORT_BYTES) return null;
      const buffer = Buffer.alloc(GNU_TIME_REPORT_BYTES + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead !== initial.size) return null;
      const fields = /^(\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+)\n?$/u.exec(
        buffer.toString("latin1", 0, bytesRead),
      );
      if (fields === null) return null;
      const cpu_ms = Math.round((Number(fields[1]) + Number(fields[2])) * 1000);
      const max_rss_bytes = Number(fields[3]) * 1024;
      if (
        !Number.isFinite(cpu_ms) ||
        !Number.isSafeInteger(max_rss_bytes) ||
        max_rss_bytes <= 0
      )
        return null;
      return { cpu_ms, max_rss_bytes };
    },
  );

type ResourceExecution =
  | { readonly kind: "unavailable"; readonly reason: string }
  | {
      readonly kind: "executed";
      readonly output: unknown;
      readonly measurement: ToolResourceMeasurement | null;
    };

/** Run a separate GNU time sample. Its instrumented wall time is not returned. */
export const executeToolWithResources = async (
  execution: ToolExecution,
): Promise<ResourceExecution> => {
  execution.signal?.throwIfAborted();
  const directory = await PrivateRuntimeRoot.create({
    prefix: "ia-tool-time-",
  }).catch(() => undefined);
  if (directory === undefined) {
    execution.signal?.throwIfAborted();
    return {
      kind: "unavailable",
      reason: "IA could not create a private GNU time report directory.",
    };
  }
  const path = join(directory.path, "usage");
  let result: ResourceExecution;
  try {
    const { output } = await executeToolCommand(execution, path);
    const measurement = await readResourceMeasurement(
      path,
      execution.signal,
    ).catch((cause: unknown) => {
      if (cause instanceof Error && "code" in cause && cause.code === "ENOENT")
        return null;
      throw cause;
    });
    result = { kind: "executed", output, measurement };
  } catch (cause) {
    await directory.close().catch((cleanup: unknown) => {
      throw new AggregateError(
        [cause, cleanup],
        "Tool resource measurement and report cleanup failed.",
      );
    });
    throw cause;
  }
  await directory.close();
  execution.signal?.throwIfAborted();
  return result;
};
