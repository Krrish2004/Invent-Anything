import { join } from "node:path";

import {
  parseBootSweep,
  sweepConflict,
  sweepReport,
  sweepVariants,
} from "../domain/invention/inventionBootSweep.js";
import { type BootOptions, readBootArgs } from "./inventionBootCommandSetup.js";
import { readBootText } from "./inventionBootFiles.js";

interface BootResult {
  readonly ok: boolean;
  readonly text: string;
}

type Boot = (
  options: BootOptions,
  signal?: AbortSignal,
  extra?: readonly string[],
) => Promise<BootResult>;

export const runBootSweep = async (
  options: BootOptions & { readonly sweep: string },
  boot: Boot,
  signal?: AbortSignal,
): Promise<BootResult> => {
  const failed = (reason: string): BootResult => ({
    ok: false,
    text: `sweep failed: ${reason}`,
  });
  if (options.gdb !== undefined) return failed("--gdb requires a single boot");
  const text = await readBootText("the sweep file", options.sweep);
  if (!text.ok) return failed(text.error);
  const axes = parseBootSweep(text.value, options.sweep);
  if (!axes.ok) return failed(axes.error);
  const extra = await readBootArgs(options.argsFile);
  if (!extra.ok) return failed(extra.error);
  const conflict = sweepConflict(axes.value, extra.value);
  if (conflict !== undefined) return failed(conflict);
  if (
    axes.value.some(({ axis }) => axis === "icount") &&
    extra.value.some((arg) => /^--?icount(?:=|$)/u.test(arg))
  )
    return failed(
      "the sweep has an icount axis: remove -icount from the QEMU argument file",
    );
  const variants = sweepVariants(axes.value);
  const results = [];
  for (const [index, { args, label }] of variants.entries()) {
    if (signal?.aborted) break;
    const keepDir = join(
      options.keepDir ?? options.workDir,
      `variant-${index + 1}`,
    );
    const outcome = await boot({ ...options, keepDir }, signal, [
      ...extra.value,
      ...args,
    ]);
    results.push({ ...outcome, label });
  }
  const summary = sweepReport(results);
  if (signal?.aborted)
    return failed(
      `stopped after ${results.length} of ${variants.length} variants`,
    );
  return { ok: summary.passed, text: summary.lines.join("\n") };
};
