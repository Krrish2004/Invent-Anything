import { artifactInspectionResultSchema } from "../artifactInspection.js";
import type { Evidence } from "../evidence.js";

/** The distinct operations that `inspect_artifact` records suggest next, in record order. */
export const nextProbesOf = (records: readonly Evidence[]): string[] => {
  const found = new Set<string>();
  for (const record of records) {
    if (record.operation !== "inspect_artifact") continue;
    // The record carries the whole inspection; only its branches matter here.
    const parsed =
      artifactInspectionResultSchema.shape.unexplored_branches.safeParse(
        (record.normalized_result as { unexplored_branches?: unknown })
          .unexplored_branches,
      );
    if (!parsed.success) continue;
    for (const branch of parsed.data)
      if (branch.next_probe !== null) found.add(branch.next_probe.operation);
  }
  return [...found];
};
