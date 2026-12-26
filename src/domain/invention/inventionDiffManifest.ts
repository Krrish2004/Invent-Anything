import { err, ok, type Result } from "../result.js";

/** Pure parts of the suite manifest of `invention-diff`: reading the output of sha256sum, checking the files of a suite against it, and the report. */

/** The most files one manifest lists. */
export const MANIFEST_MAX_ENTRIES = 50_000;

const REPORTED_PROBLEMS = 5;
/** What some editors put in front of a text file they save as UTF-8. */
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);
const ENTRY = /^([0-9a-f]{64}) [ *](.+)$/u;
const NOT_AN_ENTRY = "is not a sha256 sum, two spaces and a path";
const TOO_MANY = `the manifest lists more than ${MANIFEST_MAX_ENTRIES} files`;

/**
 * The sha256 of each file a manifest lists, by path, in manifest order. A path is relative to the
 * folder that holds the manifest file and uses forward slashes, with no `.` step and no `..` step.
 */
export type DiffManifest = ReadonlyMap<string, string>;

interface Entry {
  readonly path: string;
  readonly sum: string;
}

/** A listed path in its one form, so that `./a//b` and `a/b` name the same file. */
const normalPath = (listed: string): string =>
  listed
    .split("/")
    .filter((step) => step !== "" && step !== ".")
    .join("/");

const isOutside = (listed: string): boolean =>
  listed.startsWith("/") || listed.split("/").includes("..");

/** The entry of one line, or what is wrong with the line (the words that follow `line N`). */
const entryOf = (line: string): Result<Entry, string> => {
  const match = ENTRY.exec(line);
  const sum = match?.[1];
  const listed = match?.[2];
  if (sum === undefined || listed === undefined) return err(NOT_AN_ENTRY);
  if (isOutside(listed))
    return err("names a path outside the manifest's folder");
  const path = normalPath(listed);
  // `./` alone names the folder, not a file.
  return path === "" ? err(NOT_AN_ENTRY) : ok({ path, sum });
};

/**
 * Read a manifest, the output of sha256sum: each line is 64 lower-case hex characters, two spaces
 * (or a space and a star) and a path. Blank lines and lines that start with `#` are skipped, a
 * line may end in CRLF, and a byte order mark in front of the text is dropped. A leading `./` is
 * dropped, as are `.` steps and doubled slashes, so one file has one path. The same path may be
 * listed again with the same sum. The error names the first bad line by its number: a line of
 * another shape (also the form sha256sum writes, with a backslash in front, for a file name that
 * holds a backslash or a newline), a path listed again with another sum, or an absolute path or
 * one with a `..` step.
 */
export const parseDiffManifest = (
  text: string,
): Result<DiffManifest, string> => {
  const manifest = new Map<string, string>();
  const body = text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
  for (const [index, raw] of body.split("\n").entries()) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.trim() === "" || line.startsWith("#")) continue;
    const entry = entryOf(line);
    if (!entry.ok) return err(`line ${index + 1} ${entry.error}`);
    const { path, sum } = entry.value;
    const earlier = manifest.get(path);
    if (earlier !== undefined && earlier !== sum)
      return err(`line ${index + 1} lists ${path} again with another sum`);
    manifest.set(path, sum);
    if (manifest.size > MANIFEST_MAX_ENTRIES) return err(TOO_MANY);
  }
  if (manifest.size === 0) return err("the manifest lists no file");
  return ok(manifest);
};

/**
 * What is wrong with a suite, one problem per bad file; empty when the manifest holds. `actual`
 * gives the sha256 of the file on disk for every path of the manifest, or null when it is missing
 * (a path it lacks counts as missing). `used` holds the files the run uses, as paths in the form
 * of the manifest. Every listed file must have its listed sum and every used file must be listed,
 * so an edited file, a removed file and an added case all show. Listed files come first, in
 * manifest order; used files that are not listed come after, in the order given, each once.
 */
export const manifestProblems = (
  manifest: DiffManifest,
  actual: ReadonlyMap<string, string | null>,
  used: readonly string[],
): string[] => {
  const problems: string[] = [];
  for (const [path, sum] of manifest) {
    const found = actual.get(path) ?? null;
    if (found === sum) continue;
    problems.push(
      found === null
        ? `${path} is listed but missing`
        : `${path} does not match its sha256`,
    );
  }
  for (const path of new Set(used))
    if (!manifest.has(path)) problems.push(`${path} is not listed`);
  return problems;
};

/**
 * The text `invention-diff` prints when the manifest check fails: one line
 * `FAILED manifest <manifestPath>: <problem>` for each of the first five problems, then the count
 * of all problems and the words `no case was run`.
 */
export const formatManifestProblems = (
  problems: readonly string[],
  manifestPath: string,
): string => {
  const count =
    problems.length === 1 ? "1 problem" : `${problems.length} problems`;
  return [
    ...problems
      .slice(0, REPORTED_PROBLEMS)
      .map((problem) => `FAILED manifest ${manifestPath}: ${problem}`),
    `${count} with the manifest ${manifestPath}; no case was run`,
  ].join("\n");
};
