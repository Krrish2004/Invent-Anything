import { z } from "zod";
import { strengthenBriefNodeId } from "./inventionHardenBrief.js";
import { stalledSchema } from "./inventionRunFault.js";
import { inventionSpendSchema } from "./inventionSpend.js";

/** Every way a hardening run ends; only `dry` means two rounds in a row found no weak leaf. */
export const HARDEN_STOPS = [
  "dry",
  "round_limit",
  "budget",
  "journal_error",
  "no_progress",
  "not_started",
  "cancelled",
] as const;

/** One of {@link HARDEN_STOPS}. */
export type HardenStop = (typeof HARDEN_STOPS)[number];

/** How strengthening one weak leaf ended: the builder runs, their cost, and the files IA put back or removed. */
export const hardenedLeafSchema = z.strictObject({
  node_id: z.string(),
  attempts: z.int().min(0),
  strengthened: z.boolean(),
  reason: z.string().exactOptional(),
  spend: inventionSpendSchema.exactOptional(),
  not_started: z.literal(true).exactOptional(),
  stalled: stalledSchema.exactOptional(),
  restored: z.array(z.string()).exactOptional(),
  removed: z.array(z.string()).exactOptional(),
});

/** Inferred type of {@link hardenedLeafSchema}. */
export type HardenedLeaf = z.infer<typeof hardenedLeafSchema>;

/** One survey round: the leaves surveyed, those found weak, those strengthened and those left weak. */
export const hardenRoundSchema = z.strictObject({
  round: z.int().min(1),
  surveyed: z.array(z.string()),
  weak: z.array(z.string()),
  strengthened: z.array(z.string()),
  still_weak: z.array(z.string()),
});

/** Inferred type of {@link hardenRoundSchema}. */
export type HardenRound = z.infer<typeof hardenRoundSchema>;

/**
 * What the hardening loop reports. `survivors` are the surviving mutants of the leaves still weak
 * at the end ({@link weakAtEnd}): judging one equivalent stays the caller's decision.
 */
export const hardenResultSchema = z.strictObject({
  rounds: z.array(hardenRoundSchema),
  stopped: z.enum(HARDEN_STOPS),
  survivors: z.array(
    z.strictObject({
      node_id: z.string(),
      file: z.string(),
      line: z.int().min(1),
      operator: z.string(),
      column: z.int().min(1).exactOptional(),
      original: z.string().exactOptional(),
      replacement: z.string().exactOptional(),
    }),
  ),
  leaves: z.array(hardenedLeafSchema),
});

/** Inferred type of {@link hardenResultSchema}. */
export type HardenResult = z.infer<typeof hardenResultSchema>;

/** A survivor bullet of a strengthen brief; a brief without one names no edit to test. */
const LISTED_EDIT = /^- /mu;

/**
 * The weak rows a builder can strengthen and those it cannot, each leaf once, in row order.
 * A brief belongs to the node its heading names, and it counts only when it lists an edit. So a
 * leaf without a score, and a leaf resumed from a journal row without survivors, are `unbriefed`.
 */
export const weakLeaves = (
  rows: readonly { readonly node_id: string; readonly weak: boolean }[],
  briefs: readonly string[],
): {
  readonly strengthen: { node_id: string; brief: string }[];
  readonly unbriefed: string[];
} => {
  const briefOf = new Map<string, string>();
  for (const brief of briefs) {
    const id = strengthenBriefNodeId(brief);
    if (id !== undefined && LISTED_EDIT.test(brief)) briefOf.set(id, brief);
  }
  const weak = [
    ...new Set(rows.filter((row) => row.weak).map((row) => row.node_id)),
  ];
  return {
    strengthen: weak.flatMap((node_id) => {
      const brief = briefOf.get(node_id);
      return brief === undefined ? [] : [{ node_id, brief }];
    }),
    unbriefed: weak.filter((id) => !briefOf.has(id)),
  };
};

/**
 * What a survey round decides. A round without a weak leaf adds to the dry count, and the second
 * in a row ends the run as `dry`. A round with weak leaves resets the count, and ends the run with
 * `halted` when strengthening was halted before it. Otherwise the last round ends the run as
 * `round_limit`, and any other round ends nothing.
 */
export const surveyVerdict = (at: {
  readonly round: number;
  readonly maxRounds: number;
  readonly dry: number;
  readonly weak: number;
  readonly halted?: HardenStop | undefined;
}): { readonly dry: number; readonly stop?: HardenStop } => {
  const verdict = (dry: number, stop: HardenStop | undefined) => ({
    dry,
    ...(stop !== undefined && { stop }),
  });
  const limit: HardenStop | undefined =
    at.round >= at.maxRounds ? "round_limit" : undefined;
  if (at.weak > 0) return verdict(0, at.halted ?? limit);
  const dry = at.dry + 1;
  return verdict(dry, dry >= 2 ? "dry" : limit);
};

/**
 * The leaves weak when the run ended, in the order they were first surveyed. A leaf's state is that
 * of the last round that surveyed it: a follow-up round surveys only the leaves strengthened in the
 * round before, so a leaf an earlier round left weak stays weak until a later round surveys it.
 * A leaf strengthened in the last round that surveyed it is not listed: no survey judged it since.
 */
export const weakAtEnd = (rounds: readonly HardenRound[]): string[] => {
  const weak = new Map<string, boolean>();
  for (const round of rounds) {
    for (const id of round.surveyed) weak.set(id, false);
    for (const id of round.still_weak) weak.set(id, true);
  }
  return [...weak].flatMap(([id, still]) => (still ? [id] : []));
};

/** A stop whose limitation line needs no number. */
type FixedNoteStop = Exclude<HardenStop, "dry" | "round_limit">;

const STOP_NOTES: Readonly<Record<FixedNoteStop, string>> = {
  budget: "The builder spend reached max_usd, so IA stopped strengthening.",
  journal_error:
    "IA stopped strengthening because it could not record the run.",
  no_progress: "A round strengthened no leaf, so IA stopped.",
  not_started: "The builder could not start, so IA stopped; fix it and rerun.",
  cancelled: "The run was cancelled.",
};

/** The line for a run that did not end dry; none for one that did. */
const stopNote = (result: HardenResult): string[] => {
  const { rounds, stopped } = result;
  if (stopped === "dry") return [];
  if (stopped === "round_limit")
    return [
      `The ${rounds.length} round(s) ran out before two rounds in a row found no weak leaf.`,
    ];
  return [STOP_NOTES[stopped]];
};

/** The limitations of a hardening run: why it stopped short of dry, then one line per leaf still weak at the end. */
export const hardenLimitations = (result: HardenResult): string[] => [
  ...stopNote(result),
  ...weakAtEnd(result.rounds).map(
    (id) =>
      `Node ${id} is still weak; strengthen its tests by hand, or pass its equivalent mutants in ignore.`,
  ),
];
