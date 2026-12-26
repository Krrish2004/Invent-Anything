import { createReadStream } from "node:fs";
import { open, rm, type FileHandle } from "node:fs/promises";
import { createInterface } from "node:readline";

import {
  parseRegister,
  registerOf,
} from "../domain/invention/inventionRegisterTrace.js";
import {
  mmioTraceLine,
  parseTraceRegion,
  pciDeviceRegions,
  vfioTraceLine,
  type TraceRegion,
} from "../domain/invention/inventionTraceSources.js";
import { err, ok, type Result } from "../domain/result.js";

/** Entry lines written to a normalized output in one awaited write. */
const WRITE_BATCH = 4096;
const NEED_DEVICE_OR_REGION =
  "give --device <vendor:device> or --region <name>=0x<base>:0x<length>";
const MASK_FORM = /^0x[0-9a-fA-F]+$/u;

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The path an fs failure names, when it names one. */
const pathOf = (cause: unknown): string | undefined => {
  if (typeof cause !== "object" || cause === null || !("path" in cause))
    return undefined;
  const path = (cause as { path: unknown }).path;
  return typeof path === "string" ? path : undefined;
};

/** The line of text for a file that could not be read, or written when `output` is the file. */
export const failureText = (
  cause: unknown,
  input: string,
  output?: string,
): string =>
  output !== undefined && pathOf(cause) === output
    ? `cannot write ${output}: ${reasonOf(cause)}`
    : `cannot read ${input}: ${reasonOf(cause)}`;

/** Whether an entry line a source reader gave is a MARK rather than an access. */
const isMark = (text: string): boolean => text.startsWith("MARK ");

/** The lines each with a line end, as one text. */
export const ends = (lines: readonly string[]): string =>
  lines.map((line) => `${line}\n`).join("");

/**
 * Read the input line by line, so a recording of millions of lines is never held whole. `onLine`
 * gets each line without its line end and its 1-based number, and returns false to stop the read.
 * A stream failure is thrown once the read ends, for the caller to turn into a line of text.
 */
export const eachLine = async (
  input: string,
  onLine: (line: string, number: number) => boolean | Promise<boolean>,
): Promise<void> => {
  const stream = createReadStream(input);
  const errors: unknown[] = [];
  stream.on("error", (cause) => {
    errors.push(cause);
  });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  let number = 0;
  try {
    for await (const line of reader) {
      number += 1;
      if (!(await onLine(line, number))) break;
    }
  } finally {
    reader.close();
    stream.destroy();
  }
  const failure = errors[0];
  if (failure !== undefined) throw failure;
};

/** The regions of the device's first PCIDEV line, or none when the log has none for it. */
const deviceRegions = async (
  input: string,
  device: string,
): Promise<readonly TraceRegion[]> => {
  const found: TraceRegion[] = [];
  await eachLine(input, (line) => {
    const regions = pciDeviceRegions(line, device);
    if (regions === null) return true;
    found.push(...regions);
    return false;
  });
  return found;
};

/** The `--region` values and, for mmiotrace with a `--device`, the device's PCIDEV regions. */
export const normalizeRegions = async (
  input: string,
  format: "mmiotrace" | "vfio",
  device: string | undefined,
  regions: readonly string[],
): Promise<Result<readonly TraceRegion[], string>> => {
  const found: TraceRegion[] = [];
  for (const text of regions) {
    const region = parseTraceRegion(text);
    if (!region.ok) return err(region.error);
    found.push(region.value);
  }
  if (format !== "mmiotrace") return ok(found);
  if (device === undefined)
    return found.length === 0 ? err(NEED_DEVICE_OR_REGION) : ok(found);
  return ok([...found, ...(await deviceRegions(input, device))]);
};

/** One `<register>=0x<mask>` mask option, with the register named as registerOf prints it. */
export const parseMaskOption = (
  text: string,
): Result<{ readonly name: string; readonly mask: bigint }, string> => {
  const at = text.indexOf("=");
  if (at < 0)
    return err(
      `${JSON.stringify(text)} is not a mask such as bar0+0x70008=0xff`,
    );
  const name = parseRegister(text.slice(0, at));
  if (!name.ok) return name;
  const hex = text.slice(at + 1);
  if (!MASK_FORM.test(hex))
    return err(`the mask of ${JSON.stringify(text)} is not 0x<hex digits>`);
  return ok({ name: registerOf(name.value), mask: BigInt(hex) });
};

/**
 * The main pass of `normalize`: classify every line with the source reader of the format, write
 * the entry lines to the output in batches, and give the count line, or the refusal when no access
 * was recognised (the output is then removed).
 */
export const runNormalize = async (
  input: string,
  output: string,
  format: "mmiotrace" | "vfio",
  regions: readonly TraceRegion[],
): Promise<{ text: string; ok: boolean }> => {
  let handle: FileHandle | undefined;
  const batch: string[] = [];
  let accesses = 0;
  let marks = 0;
  let outside = 0;
  let other = 0;
  try {
    await eachLine(input, async (line) => {
      const source =
        format === "mmiotrace"
          ? mmioTraceLine(line, regions)
          : vfioTraceLine(line);
      if (source.kind === "outside") {
        outside += 1;
        return true;
      }
      if (source.kind === "other") {
        other += 1;
        return true;
      }
      if (isMark(source.text)) marks += 1;
      else accesses += 1;
      handle ??= await open(output, "w");
      batch.push(source.text);
      if (batch.length >= WRITE_BATCH) {
        await handle.write(ends(batch));
        batch.length = 0;
      }
      return true;
    });
    if (handle !== undefined) {
      if (batch.length > 0) await handle.write(ends(batch));
      await handle.close();
    }
  } catch (cause) {
    // Remove only what this run opened, so a read failure leaves a pre-existing output alone.
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
      await rm(output, { force: true }).catch(() => undefined);
    }
    return { text: failureText(cause, input, output), ok: false };
  }
  if (accesses === 0) {
    if (handle !== undefined)
      await rm(output, { force: true }).catch(() => undefined);
    return {
      text: `no access was recognised in ${input}: check --format, --device and --region`,
      ok: false,
    };
  }
  return {
    text: `normalized ${accesses} accesses and ${marks} marks into ${output}; left out: ${outside} accesses outside the regions, ${other} other lines`,
    ok: true,
  };
};
