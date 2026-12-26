import { createHash } from "node:crypto";

import { z } from "zod";

import { err, ok, type Result } from "../result.js";
import { safeParseJson } from "../safeJson.js";
import {
  compareUnicodeCodePoints,
  compositeKey,
} from "../unicodeCodePointOrder.js";
import { inventionNodeIdSchema, inventionText } from "./inventionLedger.js";

/** Pure parts of the defect list `.ia/defects.jsonl`: the row and its id, the lenient read, the open defects, their groups and their lines. */

/** Who found a failing case. */
export const DEFECT_FINDERS = [
  "diff",
  "fuzz",
  "fixpoint",
  "bench",
  "boot",
  "manual",
] as const;

/** How a case fails. */
export const DEFECT_KINDS = [
  "output",
  "exit",
  "timeout",
  "generator",
  "other",
] as const;

/** What became of a defect; only an open one asks for work. */
export const DEFECT_STATES = ["open", "repaired", "refused", "closed"] as const;

/** The longest reason and the longest note of a row. */
const TEXT_LIMIT = 400;
const PATH_LIMIT = 1024;
const ID_LENGTH = 16;
const LINES_MAX = 20;
const argvSchema = z.array(z.string().min(1).max(4096)).min(1).max(64);

const rowFields = {
  at: z.iso.datetime({ offset: true }),
  /** `defectId` of the finder and the case: every row of one defect carries it. */
  id: z.string().regex(/^[0-9a-f]{16}$/u),
  state: z.enum(DEFECT_STATES),
  finder: z.enum(DEFECT_FINDERS),
  /** The corpus path as the report prints it, or `seed <n>`. */
  case: inventionText(PATH_LIMIT),
  kind: z.enum(DEFECT_KINDS),
  reason: z.string().max(TEXT_LIMIT).exactOptional(),
  /** The first stage whose run differs from the reference. */
  stage: z.string().max(64).exactOptional(),
  /** The leaf that owns the guilty stage. */
  owner: inventionNodeIdSchema.exactOptional(),
  /** The node whose test found the case. */
  node_id: inventionNodeIdSchema.exactOptional(),
  /** An argv that runs this one case. */
  command: argvSchema.exactOptional(),
  /** Where a fuzz run saved the generated input, and the reduced one. */
  input: z.string().max(PATH_LIMIT).exactOptional(),
  reduced: z.string().max(PATH_LIMIT).exactOptional(),
  note: z.string().max(TEXT_LIMIT).exactOptional(),
};

/** One state of one defect, as appended to `.ia/defects.jsonl`. The latest row of an id is the defect. */
export const defectRowSchema = z.strictObject(rowFields);

/** Inferred type of {@link defectRowSchema}. */
export type DefectRow = z.infer<typeof defectRowSchema>;

/** What a reader accepts: the same fields, with unknown keys dropped, so a row a newer IA wrote still loads. */
const readRowSchema = z.object(rowFields);

/** Rows read from the text of the list, and the 1-based numbers of the lines that could not be read. */
export interface DefectRead {
  readonly rows: readonly DefectRow[];
  readonly skipped: readonly {
    readonly line: number;
    readonly reason: string;
  }[];
}

/** Open defects that fail the same way at the same place: one finder, node, stage, kind and owner. */
export interface DefectGroup {
  readonly key: string;
  readonly finder: DefectRow["finder"];
  readonly kind: DefectRow["kind"];
  readonly stage?: string;
  readonly owner?: string;
  readonly node_id?: string;
  /** Sorted so that the first case stands for the group: the shortest name, then code point order. */
  readonly cases: readonly DefectRow[];
}

/** The id of a defect: the first 16 hex digits of the sha256 of its finder and its case. */
export const defectId = (finder: string, casePath: string): string => {
  const key = compositeKey([finder, casePath]);
  return createHash("sha256").update(key).digest("hex").slice(0, ID_LENGTH);
};

/** A reason or a note cut to what a row holds, with an ellipsis where it was cut. */
export const cutDefectText = (text: string): string =>
  text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT - 1)}…`;

const parseLine = (text: string): Result<DefectRow, string> => {
  const json = safeParseJson(text);
  if (!json.ok) return err(`not valid JSON: ${json.error}`);
  const checked = readRowSchema.safeParse(json.value);
  if (checked.success) return ok(checked.data);
  const issue = checked.error.issues[0];
  return err(
    `does not match the row schema at "${issue?.path.join(".") ?? ""}": ${issue?.message ?? "invalid"}`,
  );
};

/** Reads the text of the list leniently: a blank line is passed over, an unreadable line is skipped and reported. */
export const parseDefectRows = (text: string): DefectRead => {
  const rows: DefectRow[] = [];
  const skipped: { line: number; reason: string }[] = [];
  for (const [index, line] of text.split("\n").entries()) {
    if (line.trim() === "") continue;
    const parsed = parseLine(line);
    if (parsed.ok) rows.push(parsed.value);
    else skipped.push({ line: index + 1, reason: parsed.error });
  }
  return { rows, skipped };
};

/** The latest row of each defect, in the order the ids first appear. The list only grows, so the order of the rows is the order of time; `at` is not compared. */
export const foldDefects = (rows: readonly DefectRow[]): DefectRow[] => {
  const latest = new Map<string, DefectRow>();
  for (const row of rows) latest.set(row.id, row);
  return [...latest.values()];
};

/** The defects whose latest row is open. */
export const openDefects = (rows: readonly DefectRow[]): DefectRow[] =>
  foldDefects(rows).filter((row) => row.state === "open");

const groupKey = (row: DefectRow): string =>
  compositeKey([
    row.finder,
    row.node_id ?? "",
    row.stage ?? "",
    row.kind,
    row.owner ?? "",
  ]);

/** Shorter names first, then code point order. The name is all that is read: no file size is. */
const byCase = (left: DefectRow, right: DefectRow): number =>
  left.case.length - right.case.length ||
  compareUnicodeCodePoints(left.case, right.case);

/** Larger groups first, then by key. */
const bySize = (left: DefectGroup, right: DefectGroup): number =>
  right.cases.length - left.cases.length ||
  compareUnicodeCodePoints(left.key, right.key);

const groupOf = (key: string, rows: readonly DefectRow[]): DefectGroup[] => {
  const cases = rows.toSorted(byCase);
  const first = cases[0];
  if (first === undefined) return [];
  const { stage, owner, node_id: nodeId } = first;
  return [
    {
      key,
      finder: first.finder,
      kind: first.kind,
      ...(stage !== undefined && { stage }),
      ...(owner !== undefined && { owner }),
      ...(nodeId !== undefined && { node_id: nodeId }),
      cases,
    },
  ];
};

/** The groups of the open defects, the largest first: one group per finder, node, stage, kind and owner. The first case of a group stands for it. */
export const defectGroups = (open: readonly DefectRow[]): DefectGroup[] => {
  const byKey = new Map<string, DefectRow[]>();
  for (const row of open) {
    const key = groupKey(row);
    const rows = byKey.get(key);
    if (rows === undefined) byKey.set(key, [row]);
    else rows.push(row);
  }
  const groups = [...byKey].flatMap(([key, rows]) => groupOf(key, rows));
  return groups.sort(bySize);
};

/** The same defect with a new state and time. A note, when given, takes the place of the old one and is cut to what a row holds; without one the old note stays. */
export const settledRow = (
  row: DefectRow,
  state: DefectRow["state"],
  at: string,
  note?: string,
): DefectRow => ({
  ...row,
  state,
  at,
  ...(note !== undefined && { note: cutDefectText(note) }),
});

const defectLine = (row: DefectRow): string => {
  const { stage, owner } = row;
  const parts = [
    row.finder,
    row.kind,
    ...(stage === undefined ? [] : [`stage ${stage}`]),
    ...(owner === undefined ? [] : [`node ${owner}`]),
  ];
  return `Defect ${row.id} (${parts.join(", ")}): ${row.case}`;
};

/** One line per open defect, at most `max` of them, then how many more are open. */
export const defectLines = (
  open: readonly DefectRow[],
  max = LINES_MAX,
): string[] => {
  const lines = open.slice(0, Math.max(0, max)).map(defectLine);
  const more = open.length - lines.length;
  return more > 0 ? [...lines, `... and ${more} more open defects`] : lines;
};
