import type { InventionVerdict } from "./inventionVerdict.js";

/** What `verify_invention` checked without running tests. */
export interface InventionVerification {
  readonly modified_nodes: readonly string[];
  /** Whether the event log replays to the ledger, or no log exists. */
  readonly replay: "match" | "mismatch" | "absent";
  readonly verdict: InventionVerdict["kind"];
}

/** The verification outcome: `ok` exactly when there are no problems. */
export interface InventionVerificationReport {
  readonly ok: boolean;
  readonly problems: string[];
}

/** Turns modified nodes and the replay result into problems; the verdict is the phase and never a problem by itself. */
export const verificationOf = (
  check: InventionVerification,
): InventionVerificationReport => {
  const problems = [
    ...check.modified_nodes.map(
      (id) => `Node ${id}'s files changed since its build`,
    ),
    ...(check.replay === "mismatch"
      ? ["The event log does not replay to the ledger"]
      : []),
  ];
  return { ok: problems.length === 0, problems };
};
