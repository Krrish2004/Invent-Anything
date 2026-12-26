import { err, ok, type Result } from "../result.js";
import { cpioFolders, cpioNameProblem } from "./inventionCpio.js";

/** The line rules of an image manifest (`tests/boot_<name>.image`): what each kind of line may hold. The parser is inventionImageManifest.ts. */

const SOURCE = /\.[cSs]$/u;
/** The start of a word the compiler reads as an option or as a file of options, not as a source. */
const OPTION_START = /^[-@]/u;
/** The most sources of one program, and the most words of a cflags line. */
const MAX_WORDS = 256;
/** Characters of a refused word that an error quotes. */
const QUOTE_CUT = 80;
const PROGRAM_USAGE = "program <guest path> <source> [<source> ...]";
const FILE_USAGE = "file <guest path> <workspace path>";
const CFLAGS_USAGE = "cflags <word> [<word> ...]";
const LDSCRIPT_USAGE = "ldscript <path>";

/** One `program` line: sources that are compiled and linked into one program of the guest. */
export interface ImageProgram {
  /** The path of the program in the guest, without its leading slash. */
  readonly guest: string;
  /** The sources, as workspace paths. */
  readonly sources: readonly string[];
  /** The 1-based line of the manifest. */
  readonly line: number;
}

/** One `file` line: a workspace file that is copied into the guest as it is. */
export interface ImageFile {
  /** The path of the file in the guest, without its leading slash. */
  readonly guest: string;
  /** The workspace path of the file that is copied. */
  readonly path: string;
  readonly line: number;
}

/** A setting a manifest gives at most once, and the line that gives it. */
interface Once<Value> {
  readonly value: Value;
  readonly line: number;
}

/** What the lines read so far have given. A new draft has two empty lists and two empty maps. */
export interface ImageDraft {
  readonly programs: ImageProgram[];
  readonly files: ImageFile[];
  /** The line of each guest path, by its name in the archive. */
  readonly guests: Map<string, number>;
  /** The first line that puts a file into each guest folder. */
  readonly folders: Map<string, number>;
  cflags?: Once<readonly string[]>;
  ldscript?: Once<string>;
}

/** Reads the words after the keyword into the draft; the reason when the line is refused, else null. */
type Read = (
  words: readonly string[],
  line: number,
  draft: ImageDraft,
) => string | null;

const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

const expected = (usage: string): string => `expected "${usage}"`;

/** Why a word cannot be a workspace path, as the words that follow it; null when it can. */
const pathProblem = (path: string): string | null => {
  if (path.startsWith("/")) return "must be relative to the workspace";
  return path.split("/").includes("..") ? "has a .. segment" : null;
};

/** Why a word cannot be a source of a program, as the words that follow it; null when it can. */
const sourceProblem = (source: string): string | null => {
  if (OPTION_START.test(source))
    return "starts with - or @, which the compiler would read as an option";
  if (!SOURCE.test(source)) return "must end in .c, .S or .s";
  return pathProblem(source);
};

/** The archive name of a guest path, entered into the draft; or why the path is refused. */
const takeGuest = (
  word: string,
  line: number,
  draft: ImageDraft,
): Result<string, string> => {
  const path = `the guest path ${quoted(word)}`;
  if (!word.startsWith("/") || word.startsWith("//"))
    return err(`${path} must start with one slash`);
  const name = word.slice(1);
  const problem = cpioNameProblem(name);
  if (problem !== null) return err(`${path} ${problem}`);
  const first = draft.guests.get(name);
  if (first !== undefined)
    return err(`${path} is given twice (first on line ${first})`);
  const inside = draft.folders.get(name);
  if (inside !== undefined)
    return err(`${path} is a folder of the guest path on line ${inside}`);
  const folders = cpioFolders(name);
  for (const folder of folders) {
    const file = draft.guests.get(folder);
    if (file !== undefined)
      return err(
        `${path} lies inside /${folder}, which line ${file} gives as a file`,
      );
  }
  draft.guests.set(name, line);
  for (const folder of folders)
    if (!draft.folders.has(folder)) draft.folders.set(folder, line);
  return ok(name);
};

const readProgram: Read = (words, line, draft) => {
  const [guestWord, ...sources] = words;
  if (guestWord === undefined || sources.length === 0)
    return expected(PROGRAM_USAGE);
  if (sources.length > MAX_WORDS)
    return `a program takes at most ${MAX_WORDS} sources`;
  for (const source of sources) {
    const problem = sourceProblem(source);
    if (problem !== null) return `the source ${quoted(source)} ${problem}`;
  }
  const guest = takeGuest(guestWord, line, draft);
  if (!guest.ok) return guest.error;
  draft.programs.push({ guest: guest.value, sources, line });
  return null;
};

const readFile: Read = (words, line, draft) => {
  const [guestWord, path, ...rest] = words;
  if (guestWord === undefined || path === undefined || rest.length > 0)
    return expected(FILE_USAGE);
  const problem = pathProblem(path);
  if (problem !== null) return `the workspace path ${quoted(path)} ${problem}`;
  const guest = takeGuest(guestWord, line, draft);
  if (!guest.ok) return guest.error;
  draft.files.push({ guest: guest.value, path, line });
  return null;
};

const readCflags: Read = (words, line, draft) => {
  if (words.length === 0) return expected(CFLAGS_USAGE);
  if (words.length > MAX_WORDS)
    return `a cflags line takes at most ${MAX_WORDS} words`;
  if (draft.cflags !== undefined)
    return `cflags is given twice (first on line ${draft.cflags.line})`;
  draft.cflags = { value: words, line };
  return null;
};

const readLdscript: Read = (words, line, draft) => {
  const [path, ...rest] = words;
  if (path === undefined || rest.length > 0) return expected(LDSCRIPT_USAGE);
  if (draft.ldscript !== undefined)
    return `ldscript is given twice (first on line ${draft.ldscript.line})`;
  const problem = pathProblem(path);
  if (problem !== null) return `the linker script ${quoted(path)} ${problem}`;
  // The script reaches the linker inside one compiler option, whose parts a comma divides.
  if (path.includes(","))
    return `the linker script ${quoted(path)} holds a comma, which would split the linker option`;
  draft.ldscript = { value: path, line };
  return null;
};

const RULES: Readonly<Record<string, Read>> = {
  program: readProgram,
  file: readFile,
  cflags: readCflags,
  ldscript: readLdscript,
};

const KINDS = Object.keys(RULES).join(", ");

/**
 * Read one line of a manifest into the draft: a line that is trimmed and neither blank nor a
 * comment, with its 1-based number. Words are split at white space, and there is no quoting. The
 * result is null, or the reason the line is refused: an unknown keyword, the wrong number of
 * words, a NUL byte, a guest path that does not start with one slash, is no archive name, is given
 * twice or is a file and a folder at once, a workspace path that is absolute or has a `..`
 * segment, a source that does not end in .c, .S or .s or that the compiler would read as an
 * option, a linker script with a comma, and a second `cflags` or `ldscript` line.
 */
export const readImageLine = (
  text: string,
  line: number,
  draft: ImageDraft,
): string | null => {
  if (text.includes("\u0000")) return "the line holds a NUL byte";
  const [kind = "", ...words] = text.split(/\s+/u);
  const rule = Object.hasOwn(RULES, kind) ? RULES[kind] : undefined;
  return rule === undefined
    ? `unknown line kind ${quoted(kind)}: write one of ${KINDS}`
    : rule(words, line, draft);
};
