import type { Evidence } from "../../domain/evidence.js";
import { nextProbesOf } from "../../domain/invention/inventionNextProbes.js";
import { ok } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";

const MAX_PROBES = 8;
type Analyzer = NonNullable<InventionServiceContext["probe"]["analyzeTarget"]>;

const failureGap = (f: { operation: string; reason: string }): string =>
  `probe ${f.operation} failed: ${f.reason}`;

/** How a target is explored: the service context, its analyzer, and the operations the caller names. */
interface Exploration {
  readonly context: InventionServiceContext;
  readonly analyze: Analyzer;
  /** Operations to run with the first inspection, such as REA's file inspectors. */
  readonly operations?: readonly string[];
}

/** Inspect the target together with the named operations, then follow its next probes for up to `depth` levels and 8 probes in all, the named ones included; failed probes come back as gap texts. */
export const exploreTarget = async (
  via: Exploration,
  target: string,
  depth: number,
  signal?: AbortSignal,
) => {
  const { context, analyze } = via;
  // A named operation counts as tried, so no level runs it a second time.
  const tried = new Set<string>(via.operations);
  const first =
    tried.size === 0
      ? await analyze.call(context.probe, target, signal)
      : await analyze.call(context.probe, target, signal, [...tried]);
  if (!first.ok) return first;
  const records = new Map<string, Evidence>();
  const add = (found: readonly Evidence[]): Evidence[] =>
    found.filter((record) => {
      const fresh = !records.has(record.evidence_id);
      records.set(record.evidence_id, record);
      return fresh;
    });
  let latest = add(first.value.records);
  const failures = first.value.failures.map(failureGap);
  for (let level = 0; level < depth; level += 1) {
    const probes = nextProbesOf(latest)
      .filter((op) => !tried.has(op))
      .slice(0, Math.max(0, MAX_PROBES - tried.size));
    if (probes.length === 0) break;
    for (const op of probes) tried.add(op);
    const probed = await analyze.call(context.probe, target, signal, probes);
    if (!probed.ok) {
      const reason = probed.error.userMessage ?? probed.error.message;
      failures.push(
        ...probes.map((operation) => failureGap({ operation, reason })),
      );
      break;
    }
    latest = add(probed.value.records);
    failures.push(...probed.value.failures.map(failureGap));
  }
  return ok({ records: [...records.values()], failures });
};
