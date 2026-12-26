import { z } from "zod";
import {
  reviewFindingSchema,
  reviewLimitations,
  type LensFinding,
} from "./inventionReview.js";
import {
  addSpend,
  inventionSpendSchema,
  NO_SPEND,
  type InventionSpend,
} from "./inventionSpend.js";

const SEVERITIES = ["blocker", "major", "minor"] as const;
/** The most lenses, findings and notes one leaf review holds, and the most characters of a note. */
const MAX_LENSES = 8;
const MAX_FINDINGS = 40;
const MAX_NOTES = 16;
const NOTE_LIMIT = 500;
const RECORD_LEAD =
  "The review panel read this leaf after its tests passed and before its build was recorded. The findings are those of the last round, on the recorded build";

/** The lead paragraph of a review record; the unresolved-blocker clause only when a finding is a blocker. */
const recordLead = (hasBlocker: boolean): string =>
  hasBlocker
    ? `${RECORD_LEAD}; a blocker among them was not resolved, because the leaf had no attempt left.`
    : `${RECORD_LEAD}.`;

/** A finding with the lens of the reviewer that reported it. */
const lensFindingSchema = reviewFindingSchema.extend({
  lens: z.string().min(1).max(32),
});

/**
 * The reviews of one dispatched leaf over its attempts. `rounds` counts the reviews run and
 * `blocked` the rounds whose blockers sent the build back to its builder. `lenses` and `findings`
 * are those of the last round; `spend` and `notes` are those of every round.
 */
export const leafReviewSchema = z.strictObject({
  rounds: z.int().min(1),
  blocked: z.int().min(0),
  lenses: z.array(z.string().max(32)).max(MAX_LENSES),
  findings: z.array(lensFindingSchema).max(MAX_FINDINGS),
  spend: inventionSpendSchema.exactOptional(),
  notes: z.array(z.string().max(NOTE_LIMIT)).max(MAX_NOTES).exactOptional(),
});

/** Parsed reviews of one dispatched leaf. */
export type LeafReview = z.infer<typeof leafReviewSchema>;

/** One dispatched leaf as the result helpers read it; a `LeafOutcome` and a `dispatched` row are both one. */
export interface ReviewedEntry {
  readonly node_id: string;
  readonly passed: boolean;
  /** What the leaf's builder runs cost. */
  readonly spend?: InventionSpend;
  /** What the review panel found on the leaf, and what it cost. */
  readonly review?: LeafReview;
}

/** The two spends of an entry. It names `spend` too, so a row typed before `review` existed is one. */
type Spent = Pick<ReviewedEntry, "spend" | "review">;

/** One round of the review panel on a leaf, as the panel reports it. */
interface ReviewRound {
  readonly lenses: readonly string[];
  readonly findings: readonly LensFinding[];
  readonly spend?: InventionSpend;
  readonly notes: readonly string[];
}

/** The spend of an invent run by kind of run; `reviewer` holds the leaf reviews and the completeness critic. */
interface KindSpends {
  readonly planner: InventionSpend;
  readonly builder: InventionSpend;
  readonly reviewer?: InventionSpend;
}

/** The `spend` and `spend_by_kind` fields of an invent result. */
interface SpendFields {
  readonly spend: InventionSpend;
  readonly spend_by_kind: KindSpends;
}

const UNSPENT: SpendFields = {
  spend: NO_SPEND,
  spend_by_kind: { planner: NO_SPEND, builder: NO_SPEND },
};

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

const cutNote = (note: string): string =>
  note.length <= NOTE_LIMIT ? note : `${note.slice(0, NOTE_LIMIT - 1)}…`;

/** The notes a review keeps: each cut to the note limit, and the latest ones when there are too many. */
const keptNotes = (notes: readonly string[]): string[] =>
  notes.map(cutNote).slice(-MAX_NOTES);

/**
 * The reviews of a leaf after one more round of the panel. The lenses and the findings become the
 * round's, the most severe findings first and no more than the schema holds; the spend and the
 * notes add up over the rounds. `sent` says that the round's blockers sent the build back.
 */
export const addReviewRound = (
  kept: LeafReview | undefined,
  round: ReviewRound,
  sent: boolean,
): LeafReview => {
  const spends = [kept?.spend, round.spend];
  const notes = keptNotes([...(kept?.notes ?? []), ...round.notes]);
  const findings = SEVERITIES.flatMap((severity) =>
    round.findings.filter((finding) => finding.severity === severity),
  );
  return {
    rounds: (kept?.rounds ?? 0) + 1,
    blocked: (kept?.blocked ?? 0) + (sent ? 1 : 0),
    lenses: round.lenses.slice(0, MAX_LENSES),
    findings: findings.slice(0, MAX_FINDINGS),
    ...(spends.some((spend) => spend !== undefined) && {
      spend: addSpend(...spends),
    }),
    ...(notes.length > 0 && { notes }),
  };
};

/** The reviews with one more note, within the note limits. */
export const withReviewNote = (
  review: LeafReview,
  note: string,
): LeafReview => ({
  ...review,
  notes: keptNotes([...(review.notes ?? []), note]),
});

/**
 * The limitation lines of the reviews of recorded leaves: each finding (an unresolved blocker
 * first), then `Node <id> review: <note>` for each note. Only the last row of a node counts, and
 * only when it passed: an earlier build of the node was replaced, and the reason of a failed row
 * already carries its blockers.
 */
export const reviewNotes = (entries: readonly ReviewedEntry[]): string[] => {
  const last = new Map(entries.map((entry, index) => [entry.node_id, index]));
  return entries.flatMap(({ node_id: id, passed, review }, index) => {
    if (!passed || review === undefined || last.get(id) !== index) return [];
    const notes = review.notes ?? [];
    return [
      ...reviewLimitations(id, review.findings),
      ...notes.map((note) => `Node ${id} review: ${note}`),
    ];
  });
};

/** The builder spend and the review spend of an entry, each undefined when none was reported; for totals. */
export const leafSpends = (entry: Spent): (InventionSpend | undefined)[] => [
  entry.spend,
  entry.review?.spend,
];

/**
 * What one dispatched leaf cost, for a budget: its builder spend with the dollars and tokens of
 * its reviews added. `runs` stays the builder's (0 when only the reviews reported a spend), so a
 * mean cost per builder run includes the reviews. Undefined when neither reported a spend.
 */
export const leafCost = (entry: Spent): InventionSpend | undefined => {
  const { spend, review } = entry;
  if (spend === undefined && review?.spend === undefined) return undefined;
  return { ...addSpend(spend, review?.spend), runs: spend?.runs ?? 0 };
};

/** The `reviewer` kind of `spend_by_kind`: the review spends of the leaves and the completeness critic's, present only when it has runs. */
export const reviewerKind = (
  dispatched: readonly Spent[],
  critic?: InventionSpend,
): { readonly reviewer?: InventionSpend } => {
  const reviews = dispatched.map((entry) => entry.review?.spend);
  const reviewer = addSpend(...reviews, critic);
  return reviewer.runs > 0 ? { reviewer } : {};
};

/**
 * The spend fields of an invent result with the completeness critic's run added: to `spend`, and
 * to `spend_by_kind.reviewer` beside the leaf reviews. `base` is the two fields as invent builds
 * them, or false when no run reported a spend; every other kind of the base is kept. Without a
 * critic spend the base comes back as it is (nothing for false).
 */
export const withCriticSpend = (
  base: false | SpendFields,
  critic: InventionSpend | undefined,
): Partial<SpendFields> => {
  if (critic === undefined) return base === false ? {} : base;
  const { spend, spend_by_kind: kinds } = base === false ? UNSPENT : base;
  return {
    spend: addSpend(spend, critic),
    spend_by_kind: { ...kinds, reviewer: addSpend(kinds.reviewer, critic) },
  };
};

type Finding = LeafReview["findings"][number];

/** A finding as two record lines: severity, lens, summary and place, then the evidence. */
const findingLines = (finding: Finding): string[] => {
  const line = finding.line === undefined ? "" : `:${finding.line}`;
  const place =
    finding.file === undefined ? "" : ` (${oneLine(finding.file)}${line})`;
  return [
    `- ${finding.severity}, ${oneLine(finding.lens)}: ${oneLine(finding.summary)}${place}`,
    `  - evidence: ${oneLine(finding.evidence)}`,
  ];
};

/**
 * The Markdown record of the reviews of one recorded leaf, kept as `.ia/briefs/review-<id>.md`:
 * the rounds, how many sent the build back and the lenses of the last round, then one bullet per
 * finding with its evidence, then the notes. Every text is put on one line.
 */
export const reviewRecord = (nodeId: string, review: LeafReview): string => {
  const { rounds, blocked, lenses, findings } = review;
  const notes = (review.notes ?? []).map((note) => `- ${oneLine(note)}`);
  const found = findings.flatMap(findingLines).join("\n");
  const counts = [
    `- rounds: ${rounds}`,
    `- rounds that sent the build back: ${blocked}`,
    `- lenses of the last round: ${lenses.length === 0 ? "none" : lenses.join(", ")}`,
  ];
  const sections = [
    `# Review of node ${nodeId}`,
    recordLead(findings.some((finding) => finding.severity === "blocker")),
    counts.join("\n"),
    "## Findings",
    found === "" ? "None." : found,
    ...(notes.length === 0 ? [] : ["## Notes", notes.join("\n")]),
  ];
  return `${sections.join("\n\n")}\n`;
};
