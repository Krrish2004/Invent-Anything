import { rm } from "node:fs/promises";

import type { Logger } from "pino";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { logCliCommand } from "../cliLogging.js";
import {
  bootReport,
  type BootReport,
} from "../domain/invention/inventionBootReport.js";
import {
  bootExitResult,
  matchBootExpect,
} from "../domain/invention/inventionBootRun.js";
import {
  annotateAddresses,
  type SymbolTable,
} from "../domain/invention/inventionBootSymbols.js";
import { err, ok } from "../domain/result.js";
import { withCommandCancellation } from "./commandCancellation.js";
import { keepBootFailure } from "./inventionBootCommandArtifacts.js";
import { debugLogSummary } from "./inventionBootCommandLog.js";
import { bootCommandOptions } from "./inventionBootCommandOptions.js";
import { bootOracles, listTraceEvents } from "./inventionBootCommandOracles.js";
import {
  prepareBoot,
  type BootOptions,
  type BootSetup,
} from "./inventionBootCommandSetup.js";
import { runBootSweep } from "./inventionBootCommandSweep.js";
import { readSymbols } from "./inventionBootHang.js";
import { runBootQemu, type BootRun } from "./inventionBootRunner.js";
import { guestVerdict } from "./inventionBootRunnerGuest.js";
import type { CliInstance } from "./types.js";

const DESCRIPTION =
  "Boot a multiboot kernel under QEMU and check serial output or frames. " +
  "Guest errors fail the boot. Optional checks cover ordered trace events, guest tests and a serial dialog. " +
  "Use --image to build a guest initrd, --sweep to run several configurations, or --list-trace to list emulator trace events without a kernel. " +
  "Failed frames retain the PPM, PNG and text description. A failed run ends with FAIL boot <name> and its reasons.";

type Symbols = (signal?: AbortSignal) => Promise<SymbolTable | undefined>;

const reportOf = async (
  run: BootRun,
  setup: BootSetup,
  options: BootOptions,
  symbols: Symbols,
): Promise<BootReport> => {
  const { debugLog, expectText, traceFile, traces } = setup;
  const oracle = await bootOracles(debugLog, traces, traceFile);
  const guest = guestVerdict(setup.guest, run.guest);
  const exit =
    run.stopped !== null
      ? err(run.stopped)
      : run.exit.timedOut
        ? bootExitResult(run.exit, options.successStatus)
        : (guest.exit ?? bootExitResult(run.exit, options.successStatus));
  const outcome = {
    expect:
      expectText === null || options.expect === undefined
        ? ok("no expect file")
        : matchBootExpect(expectText, run.serial, options.expect),
    exit,
    frames: run.frames,
    frameFailures: [...run.frameFailures, ...oracle.reasons, ...guest.failures],
    serial: run.serial,
  };
  const verdict = bootReport({ ...outcome, fault: null }, options.name);
  if (verdict.passed) {
    await rm(debugLog, { force: true });
    return {
      ...verdict,
      lines: [[...verdict.lines, ...guest.passed].join(", ")],
    };
  }
  const summary = options.debugLog ? await debugLogSummary(debugLog) : "";
  const table = summary === "" ? undefined : await symbols();
  const details = [
    table === undefined ? summary : annotateAddresses(table, summary),
    ...run.hang,
    ...oracle.faults,
    run.stderr.trimEnd().split("\n").slice(-10).join("\n"),
  ];
  return keepBootFailure(
    options.keepDir ?? setup.workDir,
    debugLog,
    run,
    (retained) => {
      const fault = [...details, retained].filter(Boolean).join("\n");
      const report = bootReport({ ...outcome, fault }, options.name);
      return { ...report, lines: [...guest.lines, ...report.lines] };
    },
  );
};

const refused = (
  reason: string,
  name: string,
): { text: string; ok: boolean } => {
  const lines = reason.split("\n");
  const [first = reason] = lines;
  return {
    text: [
      ...(lines.length > 1 ? lines : []),
      `FAIL boot ${name}: ${first}`,
    ].join("\n"),
    ok: false,
  };
};

export const runBoot = async (
  options: BootOptions,
  signal?: AbortSignal,
  sweepArgs?: readonly string[],
): Promise<{ text: string; ok: boolean }> => {
  try {
    const setup = await prepareBoot(options, signal, sweepArgs);
    if (!setup.ok) return refused(setup.error, options.name);
    let table: Promise<SymbolTable | undefined> | undefined;
    const symbols: Symbols = (diagnostic = signal) =>
      (table ??= readSymbols(options.kernel, { signal: diagnostic }));
    const { args, debugLog, frames, guest, monitorSocket, workDir } =
      setup.value;
    const run = await runBootQemu({
      qemu: options.qemu,
      args,
      debugLog,
      frames,
      guest,
      monitorSocket,
      workDir,
      timeoutMs: options.timeoutMs,
      symbols,
      signal,
    });
    if (!run.ok) return refused(run.error, options.name);
    const report = await reportOf(run.value, setup.value, options, symbols);
    return { text: report.lines.join("\n"), ok: report.passed };
  } catch (cause) {
    if (cause instanceof Error) return refused(cause.message, options.name);
    throw cause;
  }
};

export const registerInventionBootCommand = (
  cli: CliInstance,
  logger: Logger,
): void => {
  cli.command(CLI_COMMANDS.inventionBoot, {
    description: DESCRIPTION,
    options: bootCommandOptions,
    run: ({ options }) =>
      withCommandCancellation((signal) =>
        logCliCommand(logger, CLI_COMMANDS.inventionBoot, async () => {
          const { kernel, listTrace, gdb, sweep } = options;
          if (listTrace !== undefined) {
            const result = await listTraceEvents(
              options.qemu,
              listTrace,
              signal,
            );
            process.stdout.write(
              `${result.ok ? result.value.join("\n") : result.error}\n`,
            );
            if (!result.ok) process.exitCode ||= 1;
            return;
          }
          if (gdb !== undefined && kernel !== undefined && sweep === undefined)
            process.stdout.write(
              `QEMU starts paused on ${JSON.stringify(gdb)}. Attach a local debugger and continue within ${options.timeoutMs} ms.\n`,
            );
          const result =
            kernel === undefined
              ? refused("give --kernel <image>", options.name)
              : sweep === undefined
                ? await runBoot({ ...options, kernel }, signal)
                : await runBootSweep(
                    { ...options, kernel, sweep },
                    runBoot,
                    signal,
                  );
          process.stdout.write(`${result.text}\n`);
          if (!result.ok) process.exitCode ||= 1;
        }),
      ),
  });
};
