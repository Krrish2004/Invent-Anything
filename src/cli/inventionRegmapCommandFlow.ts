import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { CLI_COMMANDS } from "../cliCommandNames.js";
import { extractCHeader } from "../domain/invention/inventionCHeader.js";
import { registerMapDraft } from "../domain/invention/inventionRegisterMapDraft.js";
import {
  parseRegisterMap,
  type RegisterMap,
} from "../domain/invention/inventionRegisterMap.js";
import {
  registerHeader,
  registerHeaderName,
} from "../domain/invention/inventionRegisterHeader.js";
import { MAX_REFERENCE_BYTES } from "../invention/InventionReferenceFile.js";
import type { RegmapOptions } from "./inventionRegmapCommand.js";

const ABSENT = new Set(["ENOENT", "ENOTDIR"]);

const failed = (reason: string): { text: string; ok: boolean } => ({
  text: `regmap failed: ${reason}`,
  ok: false,
});

/** The path with forward slashes, for the map path a generated header names and a draft cites. */
const forwardSlashes = (path: string): string => path.replaceAll("\\", "/");

/** The code of a file system fault, in words. */
const codeOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause
    ? String(cause.code)
    : "unknown error";

/** Why reading a file failed, in words that end `regmap failed: <path> ...`; an absent file has its own words. */
const readFault = (cause: unknown): string =>
  ABSENT.has(codeOf(cause))
    ? "was not found"
    : `could not be read (${codeOf(cause)})`;

/** Why writing a file failed. */
const writeFault = (cause: unknown): string =>
  `could not be written (${codeOf(cause)})`;

/** True when the path exists; a stat that fails for any reason says nothing, and the write gets its turn. */
const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

/** Compare the header on disk with the one the map gives; a missing or a different file is stale. */
const checked = async (
  target: string,
  map: string,
  expected: string,
): Promise<{ text: string; ok: boolean }> => {
  const stale = {
    text: `regmap stale: ${target} does not match ${map}: run ${CLI_COMMANDS.inventionRegmap} again without --check`,
    ok: false,
  };
  let onDisk: string;
  try {
    onDisk = await readFile(target, "utf8");
  } catch (cause: unknown) {
    if (ABSENT.has(codeOf(cause))) return stale;
    return failed(`${target} ${readFault(cause)}`);
  }
  if (onDisk !== expected) return stale;
  return { text: `regmap ok: ${target} matches ${map}`, ok: true };
};

/** Write the header through a temporary file in the same folder, then rename it over the target. */
const written = async (
  target: string,
  map: string,
  parsed: RegisterMap,
  text: string,
): Promise<{ text: string; ok: boolean }> => {
  const temp = `${target}.tmp`;
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(temp, text);
    await rename(temp, target);
  } catch (cause: unknown) {
    await rm(temp, { force: true }).catch(() => undefined);
    return failed(`${target} ${writeFault(cause)}`);
  }
  const { registers, values, structs } = parsed;
  return {
    text: `regmap ok: wrote ${target} from ${map} (${registers.length} registers, ${values.length} values, ${structs.length} structures)`,
    ok: true,
  };
};

/** Read the map, parse it and generate its header; the text to print and whether it passed. */
export const generate = async (
  options: RegmapOptions,
  map: string,
): Promise<{ text: string; ok: boolean }> => {
  let bytes: Buffer;
  try {
    bytes = await readFile(map);
  } catch (cause: unknown) {
    return failed(`${map} ${readFault(cause)}`);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const parsed = parseRegisterMap(bytes.toString("utf8"), map);
  if (!parsed.ok) return failed(parsed.error);
  const header = registerHeader(parsed.value, {
    path: forwardSlashes(map),
    sha256,
  });
  if (!header.ok) return failed(header.error);
  const target =
    options.output ??
    join(dirname(map), "gen", registerHeaderName(parsed.value));
  if (options.check) return checked(target, map, header.value);
  return written(target, map, parsed.value, header.value);
};

/**
 * Draft a register map from a C header and write it to the output, which must not exist yet. A
 * draft that holds a value is parsed back first, so a header path above the source limit or a
 * device the format refuses is refused before the write; the write goes through a temporary file
 * and is renamed over the output, as `written` does.
 */
export const draft = async (
  options: RegmapOptions,
  headerPath: string,
): Promise<{ text: string; ok: boolean }> => {
  const { device, output } = options;
  if (device === undefined || output === undefined)
    return { text: "a draft needs --device and --output", ok: false };
  let text: string;
  try {
    const info = await stat(headerPath);
    if (info.size > MAX_REFERENCE_BYTES)
      return failed(
        `${headerPath} has ${info.size} bytes, above the limit of ${MAX_REFERENCE_BYTES} bytes`,
      );
    text = await readFile(headerPath, "utf8");
  } catch (cause: unknown) {
    return failed(`${headerPath} ${readFault(cause)}`);
  }
  const drafted = registerMapDraft(extractCHeader(text), {
    device,
    source: forwardSlashes(headerPath),
    ...(options.prefix !== undefined && { prefix: options.prefix }),
    ...(options.strip !== undefined && { strip: options.strip }),
    ...(options.name.length > 0 && { names: options.name }),
  });
  // A zero-value draft is the head comment and the device record only, which cannot parse.
  if (drafted.values > 0) {
    const back = parseRegisterMap(drafted.text, output);
    if (!back.ok) return failed(back.error);
  }
  if (await exists(output))
    return {
      text: `${output} exists: remove it or name another file`,
      ok: false,
    };
  const temp = `${output}.tmp`;
  try {
    await mkdir(dirname(output), { recursive: true });
    await writeFile(temp, drafted.text);
    await rename(temp, output);
  } catch (cause: unknown) {
    await rm(temp, { force: true }).catch(() => undefined);
    return failed(`${output} ${writeFault(cause)}`);
  }
  return {
    text: `regmap draft: wrote ${output} (${drafted.values} values, ${drafted.skipped} skipped, ${drafted.structs} structures listed as comments)`,
    ok: true,
  };
};
