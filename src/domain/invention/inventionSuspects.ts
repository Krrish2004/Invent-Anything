import { err, ok, type Result } from "../result.js";
import { upstreamClosure } from "./inventionBuildAdmission.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { findNode } from "./inventionModel.js";
import { nestedSourceOf } from "./inventionNested.js";
import { nestedFolder } from "./inventionNestedSource.js";
import type { RepairSuspect } from "./inventionRepairRequests.js";
import { upstreamIdsOf } from "./inventionStatus.js";
import { isLeafTestFile } from "./inventionTestOnlyLeaf.js";

/** What is known of a failure beyond the ledger: the output of the failing command; the symbols of the fault, the most telling first, each with its file when a symbol table names one; the pipeline stages a harness found at fault; and in `only` the suspects the caller chose, which replace the ranking (an empty list ranks). */
export interface SuspectHints {
  readonly output: string;
  readonly symbols?:
    | readonly { readonly name: string; readonly file?: string }[]
    | undefined;
  readonly stages?: readonly string[] | undefined;
  readonly only?: readonly string[] | undefined;
}

/** What each piece of evidence adds to the score of a leaf. */
const POINTS = { named: 8, file: 8, name: 3, stage: 6, direct: 4 };

const PATH_CHARACTER = /[\w./-]/u;
const WORD_CHARACTER = /\w/u;

/** One piece of evidence against a leaf: its points and the line that states it. */
type Evidence = readonly [points: number, why: string];

/** A suspect before its reasons are known. */
type Leaf = Omit<RepairSuspect, "why">;

interface Candidate {
  readonly suspect: RepairSuspect;
  readonly score: number;
  readonly buildId: number;
}

const baseOf = (path: string): string => path.split("/").at(-1) ?? path;

/** The file name without its last extension: `src/code-gen.c` gives `code-gen`. */
const stemOf = (path: string): string => {
  const base = baseOf(path);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? base : base.slice(0, dot);
};

/** True when the text holds the name with no letter, digit, underscore, dot, slash or hyphen directly before it (`queue.c` is not read out of `src/myqueue.c` or `lib/queue.c`) and, with `whole`, no letter, digit or underscore directly after it (`src/a.c` is not `src/a.cpp`). */
const holdsName = (text: string, name: string, whole: boolean): boolean => {
  if (name === "") return false;
  let at = text.indexOf(name);
  while (at >= 0) {
    const cut =
      PATH_CHARACTER.test(text.charAt(at - 1)) ||
      (whole && WORD_CHARACTER.test(text.charAt(at + name.length)));
    if (!cut) return true;
    at = text.indexOf(name, at + 1);
  }
  return false;
};

/** The output names a file as its whole path, or as its base name followed by a colon (`queue.c:12`). */
const byOutput = (leaf: Leaf, output: string): Evidence[] => {
  const named = [...leaf.files, ...leaf.test_files].find(
    (path) =>
      holdsName(output, path, true) ||
      holdsName(output, `${baseOf(path)}:`, false),
  );
  return named === undefined
    ? []
    : [[POINTS.named, `the output names ${named}`]];
};

/** A symbol table may give a path from another root: `/work/src/a.c` is the leaf's `src/a.c`. */
const holdsFile = (paths: readonly string[], named: string): boolean =>
  paths.some((path) => named === path || named.endsWith(`/${path}`));

/** A symbol whose file is the leaf's; else a symbol without a file that is named after a source file (`queue` or `queue_push` for `queue.c`). */
const bySymbol = (
  leaf: Leaf,
  symbols: NonNullable<SuspectHints["symbols"]>,
): Evidence[] => {
  const paths = [...leaf.files, ...leaf.test_files];
  const located = symbols.find(
    ({ file }) => file !== undefined && holdsFile(paths, file),
  );
  if (located !== undefined)
    return [[POINTS.file, `the symbol ${located.name}`]];
  const stems = leaf.files.map(stemOf);
  const namesake = symbols.find(
    ({ name, file }) =>
      file === undefined &&
      stems.some((stem) => name === stem || name.startsWith(`${stem}_`)),
  );
  return namesake === undefined
    ? []
    : [[POINTS.name, `the symbol ${namesake.name}`]];
};

const sameStage = (stage: string, stem: string): boolean =>
  stage.replaceAll("-", "_") === stem.replaceAll("-", "_");

/** A stage named as a source file is: `code_gen` for `src/code-gen.c`. */
const byStage = (leaf: Leaf, stages: readonly string[]): Evidence[] => {
  const stems = leaf.files.map(stemOf);
  const stage = stages.find((name) =>
    stems.some((stem) => sameStage(name, stem)),
  );
  return stage === undefined ? [] : [[POINTS.stage, `the stage ${stage}`]];
};

const byJoin = (joinedBy: string | undefined): Evidence[] =>
  joinedBy === undefined
    ? []
    : [[POINTS.direct, `joined directly by node ${joinedBy}`]];

/**
 * The node as a candidate when it is a leaf IA builds: a buildable decision without existing software and a passing build that records a source file.
 * Its test files are the build's test files and the recorded files on the test side (a test by name, or a boot expect file), as the hardening step reads a build. Each rule that speaks against the leaf adds its points and one line, in a fixed order.
 */
const candidateOf = (
  node: InventionNode,
  hints: SuspectHints,
  joinedBy: string | undefined,
): Candidate | undefined => {
  const { decision, build } = node;
  if (decision?.kind !== "buildable" || decision.existing !== undefined)
    return undefined;
  if (build === null || !build.passed) return undefined;
  const tests = new Set(build.test_files.map((file) => file.path));
  const recorded = build.files.map((file) => file.path);
  for (const path of recorded.filter(isLeafTestFile)) tests.add(path);
  const files = recorded.filter((path) => !tests.has(path));
  if (files.length === 0) return undefined;
  const leaf = {
    node_id: node.node_id,
    title: node.title,
    files,
    test_files: [...tests],
    test_command: [...build.test_command],
  };
  const evidence = [
    ...byOutput(leaf, hints.output),
    ...bySymbol(leaf, hints.symbols ?? []),
    ...byStage(leaf, hints.stages ?? []),
    ...byJoin(joinedBy),
  ];
  return {
    suspect: { ...leaf, why: evidence.map(([, why]) => why) },
    score: evidence.reduce((total, [points]) => total + points, 0),
    buildId: build.build_id,
  };
};

/**
 * The leaves that may be at fault when a node fails. The candidates are the node itself and every node upstream of it that is a built leaf; a nested invention is none, and its folder goes to `nested`.
 * With `hints.only` the suspects are exactly those ids, each once, in that order: the limit does not apply, nothing is omitted, and an id that is no candidate is refused.
 * Otherwise the candidates are ranked by score, the newest build first among equals; the first `limit` are kept and the rest are counted in `omitted`.
 */
export const suspectsOf = (
  ledger: InventionLedger,
  nodeId: string,
  hints: SuspectHints,
  limit: number,
): Result<
  {
    readonly suspects: RepairSuspect[];
    readonly omitted: number;
    readonly nested: string[];
  },
  string
> => {
  const failing = findNode(ledger, nodeId);
  if (!failing.ok) return err(failing.error.message);
  const direct = new Set(upstreamIdsOf(failing.value));
  const folders = new Set<string>();
  const candidates: Candidate[] = [];
  for (const id of [nodeId, ...upstreamClosure(ledger, nodeId)]) {
    const node = ledger.nodes[id];
    if (node === undefined) continue;
    const source = nestedSourceOf(node);
    if (source !== undefined) folders.add(nestedFolder(source.path));
    const joinedBy = direct.has(id) ? nodeId : undefined;
    const candidate = candidateOf(node, hints, joinedBy);
    if (candidate !== undefined) candidates.push(candidate);
  }
  const nested = [...folders];
  const only = [...new Set(hints.only ?? [])];
  if (only.length > 0) {
    const byId = new Map(
      candidates.map(({ suspect }) => [suspect.node_id, suspect] as const),
    );
    const unknown = only.find((id) => !byId.has(id));
    if (unknown !== undefined)
      return err(
        `Node ${unknown} cannot be a suspect: it is not a built leaf at or upstream of node ${nodeId}.`,
      );
    const suspects = only.flatMap((id) => byId.get(id) ?? []);
    return ok({ suspects, omitted: 0, nested });
  }
  const ranked = candidates.toSorted(
    (a, b) => b.score - a.score || b.buildId - a.buildId,
  );
  const kept = ranked.slice(0, Math.max(0, limit));
  return ok({
    suspects: kept.map(({ suspect }) => suspect),
    omitted: ranked.length - kept.length,
    nested,
  });
};
