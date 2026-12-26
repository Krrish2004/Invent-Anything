import { readFile, writeFile } from "node:fs/promises";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { generateMutants } from "../domain/invention/inventionMutants.js";
import { ok, type Result } from "../domain/result.js";
import { withStagedFiles } from "./InventionFileStage.js";
import { runInventionTest } from "./InventionTestCommand.js";

export interface MutationSurvivor {
  readonly file: string;
  readonly line: number;
  readonly operator: string;
  /** Where on the line the edit starts (1-based) and what it replaced and put there. */
  readonly column: number;
  readonly original: string;
  readonly replacement: string;
  /** The original text of the mutated line. */
  readonly source: string;
}

export interface MutationReport {
  readonly mutants: number;
  readonly killed: number;
  readonly survivors: readonly MutationSurvivor[];
}

export interface MutationOptions {
  readonly timeoutMs: number;
  readonly maxMutants: number;
  readonly signal?: AbortSignal;
}

interface Planned {
  readonly file: string;
  readonly target: string;
  readonly line: number;
  readonly operator: string;
  readonly column: number;
  readonly original: string;
  readonly replacement: string;
  readonly text: string;
}

/** Take mutants from each file in turn until `max` are chosen. */
const roundRobin = (
  perFile: readonly (readonly Planned[])[],
  max: number,
): Planned[] => {
  const chosen: Planned[] = [];
  for (let round = 0; chosen.length < max; round += 1) {
    let any = false;
    for (const list of perFile) {
      const item = list[round];
      if (item === undefined || chosen.length >= max) continue;
      chosen.push(item);
      any = true;
    }
    if (!any) break;
  }
  return chosen;
};

const planMutants = async (
  targets: readonly string[],
  files: readonly string[],
  max: number,
): Promise<Planned[]> => {
  const perFile: Planned[][] = [];
  for (const [index, target] of targets.entries()) {
    const original = await readFile(target, "utf8");
    const file = files[index] ?? target;
    perFile.push(
      generateMutants(original, max, file).map((m) => ({
        file,
        target,
        line: m.line,
        operator: m.operator,
        column: m.column,
        original: m.original,
        replacement: m.replacement,
        text: m.text,
      })),
    );
  }
  return roundRobin(perFile, max);
};

/** Mutate the implementation files one edit at a time, run the tests against each, and always restore the originals. */
export const runMutationCheck = async (
  workspace: string,
  files: readonly string[],
  command: readonly string[],
  options: MutationOptions,
): Promise<Result<MutationReport, AnalysisError>> =>
  withStagedFiles(
    workspace,
    files,
    (targets) => mutateAll({ workspace, targets, files, command, options }),
    { signal: options.signal },
  );

const sourceLine = (original: string | undefined, line: number): string =>
  (original ?? "").split("\n")[line - 1] ?? "";

interface MutateInput {
  readonly workspace: string;
  readonly targets: readonly string[];
  readonly files: readonly string[];
  readonly command: readonly string[];
  readonly options: MutationOptions;
}

const mutateAll = async ({
  workspace,
  targets,
  files,
  command,
  options,
}: MutateInput): Promise<Result<MutationReport, AnalysisError>> => {
  const planned = await planMutants(targets, files, options.maxMutants);
  const originals = new Map<string, string>();
  for (const item of planned)
    if (!originals.has(item.target))
      originals.set(item.target, await readFile(item.target, "utf8"));
  const survivors: MutationSurvivor[] = [];
  let killed = 0;
  for (const item of planned) {
    await writeFile(item.target, item.text);
    const run = await runInventionTest(
      workspace,
      command,
      options.timeoutMs,
      options.signal,
    );
    await writeFile(item.target, originals.get(item.target) ?? "");
    if (!run.ok) return run;
    if (run.value.timed_out || run.value.exit_code !== 0) killed += 1;
    else
      survivors.push({
        file: item.file,
        line: item.line,
        operator: item.operator,
        column: item.column,
        original: item.original,
        replacement: item.replacement,
        source: sourceLine(originals.get(item.target), item.line),
      });
  }
  return ok({ mutants: planned.length, killed, survivors });
};
