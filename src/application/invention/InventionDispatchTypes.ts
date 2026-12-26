import type { InventionSpend } from "../../domain/invention/inventionSpend.js";
import type { LeafReview } from "../../domain/invention/inventionLeafReview.js";
import type { Stalled } from "../../domain/invention/inventionRunFault.js";
import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";

/** The builder configuration dispatch runs leaves under. */
export type Builder = NonNullable<InventionWorkspaceConfig["builder"]>;

/** One leaf handed to the builder: where it is and which agent name holds its claim. */
export interface DispatchTarget {
  readonly workspace: string;
  readonly node_id: string;
  readonly agent: string;
  /** Files the other leaves in the same batch plan; empty or absent for a batch of one. */
  readonly rivals?: readonly string[];
  /** Called as the leaf starts an attempt and when it settles. */
  readonly report?: (event: "attempt" | "passed" | "failed") => void;
}

/** How one dispatched leaf or glued split ended. */
export interface LeafOutcome {
  readonly node_id: string;
  readonly attempts: number;
  readonly passed: boolean;
  readonly reason?: string;
  /** True when the builder could not start (not a failed build): no retry was made and the node stays buildable. */
  readonly not_started?: true;
  /** A run fault stopped dispatch and left the leaf's files in place. */
  readonly stalled?: Stalled;
  /** True when the refusal is the planner's decision at fault (the test command could not run, or an undeclared dependency): attempts stopped at once and invent replans the node. */
  readonly decision_fault?: true;
  /** True for a split built by the glue step after the leaves (its integration test), not by the builder. */
  readonly glue?: true;
  readonly spend?: InventionSpend;
  /** The spend of each model's attempts; only for preset builders, where the model is known. */
  readonly spend_by_model?: Record<string, InventionSpend>;
  /** The last attempt's builder log. */
  readonly log?: string;
  /** Files the failed attempts created that no node owned, removed after the last attempt failed. */
  readonly removed?: string[];
  /** With parallel builders, new files no node owns that this leaf could not claim; left in place, sorted. */
  readonly unattributed?: string[];
  /** The model each attempt used, in order; only for preset builders. */
  readonly models?: string[];
  readonly review?: LeafReview;
}

/** Rows that stop dispatch from starting more work. */
export const stopsCall = (
  entry: Pick<LeafOutcome, "not_started" | "stalled">,
): boolean => entry.not_started === true || entry.stalled !== undefined;
