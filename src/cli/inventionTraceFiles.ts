import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  formatTraceEntry,
  parseTraceLine,
} from "../domain/invention/inventionRegisterTrace.js";
import { traceCutter } from "../domain/invention/inventionRegisterTraceCut.js";
import { traceSummarizer } from "../domain/invention/inventionRegisterTraceSummary.js";
import { MAX_REFERENCE_BYTES } from "../invention/InventionReferenceFile.js";
import {
  eachLine,
  ends,
  failureText,
  normalizeRegions,
  parseMaskOption,
  runNormalize,
} from "./inventionTraceFilesRun.js";

/** The options of one `normalize` run. */
export interface TraceNormalizeOptions {
  readonly input: string;
  readonly output: string;
  readonly format: "mmiotrace" | "vfio";
  readonly device?: string | undefined;
  readonly regions: readonly string[];
}

/** The options of one `slice` run. */
export interface TraceSliceOptions {
  readonly input: string;
  readonly output: string;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly first?: number | undefined;
  readonly last?: number | undefined;
  readonly drop: readonly string[];
  /** Each `<register>=0x<mask>`; the register names a write's mask. */
  readonly masks: readonly string[];
  readonly keepRepeats: boolean;
}

/**
 * Turn a recorded log into a trace file. The regions come from the `regions` option and, for
 * mmiotrace with a `device`, from that device's first PCIDEV line; mmiotrace with neither is
 * refused before the input is opened, and an output that names the input is refused before
 * anything is read or written. A file that cannot be read or written is a line of text with the
 * reason and ok false, never a rejection.
 */
export const normalizeTraceFile = async (
  options: TraceNormalizeOptions,
): Promise<{ text: string; ok: boolean }> => {
  if (resolve(options.input) === resolve(options.output))
    return {
      text: "normalize will not write over the input: give --output a different file",
      ok: false,
    };
  try {
    const regions = await normalizeRegions(
      options.input,
      options.format,
      options.device,
      options.regions,
    );
    if (!regions.ok) return { text: regions.error, ok: false };
    return await runNormalize(
      options.input,
      options.output,
      options.format,
      regions.value,
    );
  } catch (cause) {
    return {
      text: failureText(cause, options.input, options.output),
      ok: false,
    };
  }
};

/**
 * Cut a window out of a trace file, apply the policy and write a slice small enough to be a
 * reference file. `maxBytes` is the byte limit, the most a reference file may have; a slice above
 * it stops the run with nothing written. A refused mask, register, cut or input line is the text.
 */
export const sliceTraceFile = async (
  options: TraceSliceOptions,
  maxBytes: number = MAX_REFERENCE_BYTES,
): Promise<{ text: string; ok: boolean }> => {
  const masks = new Map<string, bigint>();
  for (const text of options.masks) {
    const mask = parseMaskOption(text);
    if (!mask.ok) return { text: mask.error, ok: false };
    masks.set(mask.value.name, mask.value.mask);
  }
  const cut = traceCutter({
    ...(options.from !== undefined && { from: options.from }),
    ...(options.to !== undefined && { to: options.to }),
    ...(options.first !== undefined && { first: options.first }),
    ...(options.last !== undefined && { last: options.last }),
    drop: options.drop,
    masks,
    keepRepeats: options.keepRepeats,
  });
  if (!cut.ok) return { text: cut.error, ok: false };
  const lines: string[] = [];
  let bytes = 0;
  let stop: { text: string; ok: boolean } | undefined;
  try {
    await eachLine(options.input, (line, number) => {
      if (stop !== undefined) return false;
      const parsed = parseTraceLine(line);
      if (!parsed.ok) {
        stop = {
          text: `${options.input}:${number}: ${parsed.error}`,
          ok: false,
        };
        return false;
      }
      if (parsed.value === null) return true;
      for (const entry of cut.value.feed(parsed.value)) {
        const text = formatTraceEntry(entry);
        lines.push(text);
        bytes += Buffer.byteLength(text) + 1;
      }
      if (bytes > maxBytes) {
        stop = {
          text: `the slice passes ${maxBytes} bytes, the most a reference file may have: cut a smaller window`,
          ok: false,
        };
        return false;
      }
      return true;
    });
  } catch (cause) {
    return {
      text: failureText(cause, options.input, options.output),
      ok: false,
    };
  }
  if (stop !== undefined) return stop;
  const end = cut.value.finish();
  if (end.problem !== undefined) return { text: end.problem, ok: false };
  // The read the cutter held back is released only at finish; it is part of the slice.
  for (const entry of end.entries) {
    const text = formatTraceEntry(entry);
    lines.push(text);
    bytes += Buffer.byteLength(text) + 1;
  }
  if (bytes > maxBytes) {
    return {
      text: `the slice passes ${maxBytes} bytes, the most a reference file may have: cut a smaller window`,
      ok: false,
    };
  }
  try {
    await writeFile(options.output, ends(lines));
  } catch (cause) {
    return {
      text: failureText(cause, options.input, options.output),
      ok: false,
    };
  }
  return {
    text: `kept ${end.kept} of ${end.accesses} accesses (${end.dropped} dropped, ${end.folded} repeated reads folded) into ${options.output}, ${bytes} bytes`,
    ok: true,
  };
};

/**
 * Print what a planner should read before it plans a driver: every entry of a trace file through
 * the summarizer, as its lines. A refused input line ends the run with its line number, as in a
 * slice.
 */
export const summarizeTraceFile = async (
  input: string,
): Promise<{ text: string; ok: boolean }> => {
  const summarizer = traceSummarizer();
  let stop: { text: string; ok: boolean } | undefined;
  try {
    await eachLine(input, (line, number) => {
      if (stop !== undefined) return false;
      const parsed = parseTraceLine(line);
      if (!parsed.ok) {
        stop = { text: `${input}:${number}: ${parsed.error}`, ok: false };
        return false;
      }
      if (parsed.value !== null) summarizer.add(parsed.value);
      return true;
    });
  } catch (cause) {
    return { text: failureText(cause, input), ok: false };
  }
  if (stop !== undefined) return stop;
  return { text: summarizer.lines().join("\n"), ok: true };
};
