import {
  cutDefectText,
  defectId,
  defectRowSchema,
  type DefectRow,
} from "./inventionDefects.js";
import type { TriagedCase } from "./inventionDefectTriage.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { isTestFile } from "./inventionTestDiscovery.js";

/** Pure part of defect triage that makes rows of triaged cases: the leaf that owns a stage, the command that runs one case alone, and the open rows. */

/** Where and when the cases of a report were found. */
interface Found {
  readonly finder: DefectRow["finder"];
  readonly at: string;
  /** The node whose test printed the report. */
  readonly node_id?: string;
  /** That test's command. */
  readonly command?: readonly string[];
  /** The ledger in which the owners of the stages are looked up. */
  readonly ledger?: InventionLedger;
}

/** The word that names the differential runner in a command, and its options that take a value (`readWords` of inventionDiffCommandCheck.ts). */
const COMMAND = "invention-diff";
const VALUE_OPTIONS = new Set([
  "--subject",
  "--corpus",
  "--oracle",
  "--timeout-ms",
  "--expected-ext",
  "--expected-failures",
  "--manifest",
  "--stages",
]);
/** What a run of one case goes without: the list and the manifest speak of the whole suite. */
const DROPPED = new Set(["--expected-failures", "--manifest", "--summary"]);
/** Characters a glob reads as a pattern: a case that holds one cannot stand as a corpus. */
const GLOB = /[*?[\]{}()!\\]/u;
const PASS_AFFIX = /^pass_|_pass$/gu;

/** How a stage name and the base name of a file compare: lower case, a hyphen as an underscore, and without a leading `pass_` or a trailing `_pass`. */
const stageKey = (name: string): string => {
  const plain = name.toLowerCase().replaceAll("-", "_");
  return plain.replace(PASS_AFFIX, "");
};

const stemOf = (path: string): string => {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? base : base.slice(0, dot);
};

/** True when a source file that the node plans or recorded is named after the stage; a test file is none. */
const ownsStage = (node: InventionNode, wanted: string): boolean => {
  const { decision, build } = node;
  const planned = decision?.kind === "buildable" ? (decision.files ?? []) : [];
  const built = (build?.files ?? []).map((file) => file.path);
  return [...planned, ...built].some(
    (path) => !isTestFile(path) && stageKey(stemOf(path)) === wanted,
  );
};

/**
 * The id of the one node that owns a stage: a source file it plans or recorded has the stage name
 * as its base name without the extension (`src/lower.c`, `src/pass_lower.c` and `src/Lower.ts` own
 * the stage `lower`; a hyphen and an underscore count as the same). Undefined when no node has
 * such a file, and when more than one has.
 */
export const stageOwner = (
  ledger: InventionLedger,
  stage: string,
): string | undefined => {
  const wanted = stageKey(stage);
  if (wanted === "") return undefined;
  const nodes = Object.values(ledger.nodes);
  const owners = nodes.filter((node) => ownsStage(node, wanted));
  return owners.length === 1 ? owners[0]?.node_id : undefined;
};

/** The option a word names, `--timeoutMs` as `--timeout-ms` and without a value joined by `=`; the empty text for any other word. */
const optionOf = (word: string): string => {
  if (!word.startsWith("--")) return "";
  const cut = word.indexOf("=");
  const name = cut < 0 ? word : word.slice(0, cut);
  return name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
};

/**
 * The command that runs one case alone, for a command that runs `invention-diff` with a corpus:
 * the same words with the case as the corpus and without the expected-failures list, the manifest
 * and the summary. The words are read as the command reads them: an option that takes a value has
 * it after `=`, or in the next word, whatever that word is. Undefined for any other command, for a
 * seed of the fuzzer, and for a case whose name a glob would read as a pattern.
 */
export const singleCaseCommand = (
  command: readonly string[],
  casePath: string,
): string[] | undefined => {
  const at = command.findIndex((word) => word.endsWith(COMMAND));
  if (at < 0 || casePath.startsWith("seed ") || GLOB.test(casePath))
    return undefined;
  const words = command.slice(0, at + 1);
  let found = false;
  let index = at + 1;
  while (index < command.length) {
    const word = command[index] ?? "";
    const name = optionOf(word);
    const joined = word.indexOf("=");
    const apart = VALUE_OPTIONS.has(name) && joined < 0;
    const value = apart ? command.slice(index + 1, index + 2) : [];
    index += 1 + value.length;
    if (name === "--corpus") {
      found = true;
      if (apart) words.push(word, casePath);
      else words.push(`${word.slice(0, joined)}=${casePath}`);
    } else if (!DROPPED.has(name)) {
      words.push(word, ...value);
    }
  }
  return found ? words : undefined;
};

const ownerOf = (found: Found, stage?: string): string | undefined => {
  if (found.ledger === undefined || stage === undefined) return undefined;
  return stageOwner(found.ledger, stage);
};

const aloneOf = (found: Found, name: string): string[] | undefined => {
  if (found.command === undefined) return undefined;
  return singleCaseCommand(found.command, name);
};

/** The open row of one case; none for a case that fits no row. */
const rowOf = (triaged: TriagedCase, found: Found): DefectRow[] => {
  const { stage, input, reduced, case: name } = triaged;
  const { finder, node_id: nodeId } = found;
  const owner = ownerOf(found, stage);
  const alone = aloneOf(found, name);
  const bare = {
    at: found.at,
    id: defectId(finder, name),
    state: "open" as const,
    finder,
    case: name,
    kind: triaged.kind,
    reason: cutDefectText(triaged.reason),
    ...(nodeId !== undefined && { node_id: nodeId }),
  };
  const full = {
    ...bare,
    ...(stage !== undefined && { stage }),
    ...(owner !== undefined && { owner }),
    ...(alone !== undefined && { command: alone }),
    ...(input !== undefined && { input }),
    ...(reduced !== undefined && { reduced }),
  };
  for (const row of [full, bare]) {
    const checked = defectRowSchema.safeParse(row);
    if (checked.success) return [checked.data];
  }
  return [];
};

/**
 * Open rows for the triaged cases: the id, the owner of the stage when a ledger is given, and the
 * command that runs the case alone when the test command is given. A row whose extras do not fit
 * the row schema is made without them, and a case that still fits no row (a name of more than
 * 1024 characters) is left out, so that one odd case cannot refuse the whole append.
 */
export const defectRowsOf = (
  cases: readonly TriagedCase[],
  found: Found,
): DefectRow[] => cases.flatMap((triaged) => rowOf(triaged, found));
