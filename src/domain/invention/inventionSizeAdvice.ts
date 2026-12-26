import {
  INVENTION_NODE_LOC_LIMIT,
  INVENTION_NODE_LOC_SPILL_LIMIT,
} from "./inventionLedger.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

type Statuses = ReadonlyMap<string, InventionNodeStatus>;
type Sample = {
  estimated: number;
  built: number;
  language: string | null;
  area: string | null;
};

/** Estimate-to-built ratios overall and per file extension and directory. */
export type InventionEstimateRatios = {
  overall: number | null;
  by_language: Record<string, number>;
  by_area: Record<string, number>;
};

const MIN_SAMPLES = 3;

const extensionOf = (path: string): string | null => {
  const dot = path.lastIndexOf(".");
  return dot > path.lastIndexOf("/") + 1 ? path.slice(dot + 1) : null;
};

const areaOf = (path: string): string =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".";

const completedSamples = (
  ledger: InventionLedger,
  statuses: Statuses,
): Sample[] =>
  Object.values(ledger.nodes).flatMap((node) => {
    if (
      node.decision?.kind !== "buildable" ||
      node.build === null ||
      statuses.get(node.node_id) !== "complete"
    )
      return [];
    const main = node.build.files.reduce<{ path: string; loc: number } | null>(
      (best, file) => (best === null || file.loc > best.loc ? file : best),
      null,
    );
    return [
      {
        estimated: node.decision.estimated_loc,
        built: node.build.loc,
        language: main === null ? null : extensionOf(main.path),
        area: main === null ? null : areaOf(main.path),
      },
    ];
  });

const ratioOf = (samples: readonly Sample[]): number | null => {
  if (samples.length < MIN_SAMPLES) return null;
  const built = samples.reduce((sum, s) => sum + s.built, 0);
  const estimated = samples.reduce((sum, s) => sum + s.estimated, 0);
  return Math.round((built / estimated) * 100) / 100;
};

const grouped = (
  samples: readonly Sample[],
  keyOf: (sample: Sample) => string | null,
): Record<string, number> => {
  const groups = new Map<string, Sample[]>();
  for (const sample of samples) {
    const key = keyOf(sample);
    if (key !== null) groups.set(key, [...(groups.get(key) ?? []), sample]);
  }
  return Object.fromEntries(
    [...groups].flatMap(([key, group]) => {
      const ratio = ratioOf(group);
      return ratio === null ? [] : [[key, ratio] as const];
    }),
  );
};

/** Built over estimated lines overall, by file extension and by directory; each needs 3 samples. */
export const estimateRatios = (
  ledger: InventionLedger,
  statuses: Statuses,
): InventionEstimateRatios => {
  const samples = completedSamples(ledger, statuses);
  return {
    overall: ratioOf(samples),
    by_language: grouped(samples, (sample) => sample.language),
    by_area: grouped(samples, (sample) => sample.area),
  };
};

/** Built lines over estimated lines for complete buildable nodes, or null under 3 samples. */
export const estimateRatio = (
  ledger: InventionLedger,
  statuses: Statuses,
): number | null => estimateRatios(ledger, statuses).overall;

const ratioFor = (
  ratios: InventionEstimateRatios,
  files: readonly string[],
): number | null => {
  for (const path of files) {
    const area = ratios.by_area[areaOf(path)];
    if (area !== undefined) return area;
  }
  for (const path of files) {
    const language = extensionOf(path);
    const found = language === null ? undefined : ratios.by_language[language];
    if (found !== undefined) return found;
  }
  return ratios.overall;
};

/** One advice string when an unbuilt buildable node is predicted to spill past 120 lines, a warning past 240. */
export const sizeAdvice = (
  ledger: InventionLedger,
  statuses: Statuses,
  nodeId: string,
): string[] => {
  const node: InventionNode | undefined = Object.hasOwn(ledger.nodes, nodeId)
    ? ledger.nodes[nodeId]
    : undefined;
  if (
    node?.decision?.kind !== "buildable" ||
    statuses.get(nodeId) === "complete"
  )
    return [];
  const ratio = ratioFor(
    estimateRatios(ledger, statuses),
    node.decision.files ?? [],
  );
  if (ratio === null) return [];
  const estimate = node.decision.estimated_loc;
  const predicted = Math.round(estimate * ratio);
  const head = `Estimates here run ×${ratio}; this ${estimate}-line estimate predicts about ${predicted} lines`;
  if (predicted > INVENTION_NODE_LOC_SPILL_LIMIT)
    return [
      `${head}, likely over the ${INVENTION_NODE_LOC_SPILL_LIMIT}-line spill limit; split it.`,
    ];
  if (predicted > INVENTION_NODE_LOC_LIMIT)
    return [
      `${head}, likely to spill past the ${INVENTION_NODE_LOC_LIMIT}-line target.`,
    ];
  return [];
};
