import { lstat, mkdir, rm } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

import {
  bootQemuArgs,
  parseBootArgs,
} from "../domain/invention/inventionBootArgs.js";
import {
  parseFrameExpectation,
  type FrameExpectation,
} from "../domain/invention/inventionFrameExpect.js";
import { parseTraceFile } from "../domain/invention/inventionQemuGuestLog.js";
import { err, ok, type Result } from "../domain/result.js";
import { bootKernelProblem, readBootText } from "./inventionBootFiles.js";
import {
  bootImagePath,
  buildBootImage,
  type BootImageOptions,
} from "./inventionBootImage.js";
import {
  readBootGuest,
  type BootGuest,
  type BootGuestOptions,
} from "./inventionBootRunnerGuest.js";

const MONITOR_SOCKET = "monitor.sock";
const DEBUG_LOG = "qemu.log";
/** One `--frame` value: the frame's name, an equals sign, the path of its expectation file. */
const FRAME_OPTION = /^([A-Za-z0-9_-]{1,64})=(.+)$/su;
const NOTHING_CHECKED =
  "give --expect or --frame: with neither, a QEMU that cannot start would pass, because it exits with status 1 as qemu_exit(0) does";

/** The options of one `invention-boot` call, as the command line gave them. */
export interface BootOptions extends BootGuestOptions, BootImageOptions {
  readonly kernel: string;
  /** The name of the boot test; a failure carries it in its last line. */
  readonly name: string;
  readonly qemu: string;
  readonly argsFile?: string | undefined;
  readonly trace?: string | undefined;
  readonly gdb?: string | undefined;
  readonly keepDir?: string | undefined;
  readonly expect?: string | undefined;
  /** One `<name>=<file>` per frame. */
  readonly frame: readonly string[];
  readonly timeoutMs: number;
  readonly successStatus: number;
  readonly debugLog: boolean;
  readonly workDir: string;
}

export interface BootSetup {
  readonly args: readonly string[];
  readonly expectText: string | null;
  readonly frames: ReadonlyMap<string, FrameExpectation>;
  readonly workDir: string;
  /** The monitor socket, or null when its path cannot fit and no frame needs it. */
  readonly monitorSocket: string | null;
  readonly debugLog: string;
  readonly traces: readonly string[];
  readonly traceFile: string | undefined;
  readonly guest: BootGuest | undefined;
}

/** The expectation file of each frame name, from the `--frame` values (`<name>=<file>` each). */
export const parseFrameOptions = (
  values: readonly string[],
): Result<Map<string, string>, string> => {
  const files = new Map<string, string>();
  for (const value of values) {
    const [, name, file] = FRAME_OPTION.exec(value) ?? [];
    if (name === undefined || file === undefined)
      return err(
        `--frame ${JSON.stringify(value)} must be <name>=<file>, the name 1 to 64 letters, digits, _ and -`,
      );
    if (files.has(name)) return err(`--frame names the frame ${name} twice`);
    files.set(name, file);
  }
  return ok(files);
};

/** The extra QEMU arguments of the argument file; every refused line is reported with the file. */
export const readBootArgs = async (
  file: string | undefined,
): Promise<Result<string[], string>> => {
  if (file === undefined) return ok([]);
  const text = await readBootText("the QEMU argument file", file);
  if (!text.ok) return text;
  const parsed = parseBootArgs(text.value);
  if (parsed.ok) return parsed;
  const lines = parsed.error.split("\n").map((line) => `${file}: ${line}`);
  return err(lines.join("\n"));
};

const readExpect = async (
  file: string | undefined,
): Promise<Result<string | null, string>> =>
  file === undefined ? ok(null) : readBootText("the expect file", file);

const readTrace = async (
  file: string | undefined,
): Promise<Result<string[], string>> => {
  if (file === undefined) return ok([]);
  const text = await readBootText("the trace file", file);
  return text.ok ? parseTraceFile(text.value, file) : text;
};

/** The parsed expectation of each frame; an error names the first file that is missing or wrong. */
const readFrames = async (
  files: ReadonlyMap<string, string>,
): Promise<Result<Map<string, FrameExpectation>, string>> => {
  const frames = new Map<string, FrameExpectation>();
  for (const [name, file] of files) {
    const text = await readBootText(`the expectation of frame ${name},`, file);
    if (!text.ok) return text;
    const expectation = parseFrameExpectation(text.value, file);
    if (!expectation.ok) return expectation;
    frames.set(name, expectation.value);
  }
  return ok(frames);
};

/**
 * The shorter spelling of a path: absolute, or relative to the current directory, which is itself
 * spelled `.`. A unix socket path holds about 100 bytes, and a workspace often sits deeper than that.
 */
const shortPath = (path: string): string => {
  const absolute = resolve(path);
  const fromHere = relative(process.cwd(), absolute);
  // The current directory: `relative` gives an empty string for it.
  if (fromHere === "") return ".";
  return Buffer.byteLength(fromHere) < Buffer.byteLength(absolute)
    ? fromHere
    : absolute;
};

/** Do not ask QEMU to replace an existing path for a caller-selected debugger socket. */
const checkDebuggerPath = async (
  path: string,
  reserved: readonly (string | undefined)[],
): Promise<Result<void, string>> => {
  const absolute = resolve(path);
  if (reserved.some((file) => file !== undefined && resolve(file) === absolute))
    return err("--gdb must use a different path from the harness outputs");
  const existing = await lstat(path).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return undefined;
    throw cause;
  });
  return existing === undefined
    ? ok(undefined)
    : err(`debugger socket path already exists: ${path}`);
};

/**
 * Validate boot inputs before making the work directory and building the optional initrd.
 */
export const prepareBoot = async (
  options: BootOptions,
  signal?: AbortSignal,
  sweepArgs?: readonly string[],
): Promise<Result<BootSetup, string>> => {
  const files = parseFrameOptions(options.frame);
  if (!files.ok) return files;
  if (options.expect === undefined && files.value.size === 0)
    return err(NOTHING_CHECKED);
  const problem = await bootKernelProblem(options.kernel);
  if (problem !== null) return err(problem);
  const extra =
    sweepArgs === undefined
      ? await readBootArgs(options.argsFile)
      : ok(sweepArgs);
  if (!extra.ok) return extra;
  const expectText = await readExpect(options.expect);
  if (!expectText.ok) return expectText;
  const frames = await readFrames(files.value);
  if (!frames.ok) return frames;
  const traces = await readTrace(options.trace);
  if (!traces.ok) return traces;
  const guest = await readBootGuest(options);
  if (!guest.ok) return guest;
  const workDir = shortPath(options.workDir);
  const socket = join(workDir, MONITOR_SOCKET);
  const debugLog = join(workDir, DEBUG_LOG);
  const initrd =
    options.image === undefined
      ? ok(undefined)
      : bootImagePath(options.kernel, workDir, extra.value);
  if (!initrd.ok) return initrd;
  const asked = {
    kernel: options.kernel,
    extra: [
      ...(initrd.value === undefined ? [] : ["-initrd", initrd.value]),
      ...extra.value,
    ],
    debugLog,
    interrupts: options.debugLog,
    traces: traces.value,
    gdbSocket: options.gdb,
  };
  const withMonitor = bootQemuArgs({ ...asked, monitorSocket: socket });
  const monitorSocket = withMonitor.ok || frames.value.size > 0 ? socket : null;
  const args =
    monitorSocket === null
      ? bootQemuArgs({ ...asked, monitorSocket })
      : withMonitor;
  if (!args.ok) return args;
  if (options.gdb !== undefined) {
    const debuggerPath = await checkDebuggerPath(options.gdb, [
      socket,
      debugLog,
      initrd.value,
    ]);
    if (!debuggerPath.ok) return debuggerPath;
  }
  if (signal?.aborted) return err("the run was cancelled");
  await mkdir(workDir, { recursive: true });
  // A socket or a log left by an earlier run must not be taken for this run's.
  for (const stale of [monitorSocket, debugLog])
    if (stale !== null) await rm(stale, { force: true });
  if (initrd.value !== undefined) {
    const image = await buildBootImage(options, workDir, initrd.value, signal);
    if (!image.ok) return image;
  }
  return ok({
    args: args.value,
    expectText: expectText.value,
    frames: frames.value,
    workDir,
    monitorSocket,
    debugLog,
    traces: traces.value,
    traceFile: options.trace,
    guest: guest.value,
  });
};
