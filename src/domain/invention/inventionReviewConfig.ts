import { z } from "zod";
import { depthOf } from "./inventionTreeShape.js";

/** The lenses a reviewer can read a built leaf through. */
export const REVIEW_LENSES = [
  "contract",
  "interfaces",
  "facts",
  "coverage",
] as const;

/** One of {@link REVIEW_LENSES}. */
export type ReviewLens = (typeof REVIEW_LENSES)[number];

/** The lenses of a reviewer block that names none; `facts` is the one to add for hardware, file format and tool work. */
export const DEFAULT_REVIEW_LENSES: readonly ReviewLens[] = [
  "contract",
  "interfaces",
  "coverage",
];

const unique = (lenses: readonly string[]): boolean =>
  new Set(lenses).size === lenses.length;

/** The read-only reviewer a workspace configures: a command or a preset, its lenses, and which leaves it reviews. */
export const reviewerConfigSchema = z
  .strictObject({
    command: z
      .array(z.string().min(1).max(4096))
      .min(1)
      .max(64)
      .exactOptional()
      .describe("The reviewer command; the brief path is appended."),
    preset: z
      .literal("claude")
      .exactOptional()
      .describe("A built-in read-only reviewer instead of command: claude."),
    model: z
      .string()
      .min(1)
      .max(64)
      .exactOptional()
      .describe(
        "Model for the claude preset (default opus, the planner default).",
      ),
    max_run_usd: z
      .number()
      .positive()
      .max(1000)
      .exactOptional()
      .describe(
        "Dollar cap for one reviewer run (claude preset: --max-budget-usd).",
      ),
    lenses: z
      .array(z.enum(REVIEW_LENSES))
      .max(4)
      .refine(unique, "must be unique")
      .default([...DEFAULT_REVIEW_LENSES])
      .describe(
        "Lenses that review a built leaf, one reviewer each; an empty list switches leaf reviews off.",
      ),
    concurrency: z
      .int()
      .min(1)
      .max(3)
      .default(1)
      .describe("Reviewers run at once on one leaf, 1 to 3."),
    timeout_ms: z
      .int()
      .min(1000)
      .max(3_600_000)
      .default(600_000)
      .describe("Time one reviewer run may take."),
    min_loc: z
      .int()
      .min(1)
      .max(120)
      .exactOptional()
      .describe("Review only leaves whose estimated_loc is at least this."),
    max_depth: z
      .int()
      .min(0)
      .max(24)
      .exactOptional()
      .describe("Review only leaves at most this many levels below the root."),
    completeness: z
      .boolean()
      .default(true)
      .describe(
        "True to run the completeness critic when the invention is complete.",
      ),
  })
  .refine(
    (reviewer) =>
      (reviewer.command === undefined) !== (reviewer.preset === undefined),
    "give exactly one of command and preset",
  );

/** The parsed reviewer block of `.ia/config.json`. */
export type ReviewerConfig = z.output<typeof reviewerConfigSchema>;

/** True when the reviewer has a lens and the leaf passes its size and depth filters. */
export const reviewsLeaf = (
  reviewer: Pick<ReviewerConfig, "lenses" | "min_loc" | "max_depth">,
  leaf: { readonly node_id: string; readonly estimated_loc: number },
): boolean => {
  const { lenses, min_loc: minLoc, max_depth: maxDepth } = reviewer;
  if (lenses.length === 0) return false;
  if (minLoc !== undefined && leaf.estimated_loc < minLoc) return false;
  return maxDepth === undefined || depthOf(leaf.node_id) <= maxDepth;
};
