import type { InventionEvent } from "./inventionEvents.js";
import { isSpilled } from "./inventionBuildFileRules.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { billOfMaterials, bomMarkdown } from "./inventionBillOfMaterials.js";
import { inventionProgress } from "./inventionProgress.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { depthOf, preOrder } from "./inventionTreeShape.js";
import { inventionVerdict } from "./inventionVerdict.js";

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

const nodesOf = (ledger: InventionLedger): InventionNode[] =>
  preOrder(ledger.nodes).map((id) => ledger.nodes[id] as InventionNode);

const buildNote = (node: InventionNode): string => {
  const { build } = node;
  if (build === null) return "";
  const parts = [
    `${build.loc} lines`,
    ...(isSpilled(build.loc) ? ["spilled"] : []),
    ...(build.mutation === undefined
      ? []
      : [`mutation ${build.mutation.killed}/${build.mutation.mutants}`]),
  ];
  return `, ${parts.join(", ")}`;
};

const treeLines = (nodes: readonly InventionNode[], statuses: Statuses) =>
  nodes.map(
    (node) =>
      `${"  ".repeat(depthOf(node.node_id))}- \`${node.node_id}\` ${node.title} — ${statuses.get(node.node_id) ?? "unknown"}${buildNote(node)}`,
  );

const constraintLines = (nodes: readonly InventionNode[]): string[] => {
  const lines = nodes.flatMap(({ node_id, title, decision }) => {
    if (decision?.kind !== "blocked") return [];
    const kind = decision.invariant === true ? "invariant" : "contingent";
    const best =
      decision.best_achievable === undefined
        ? ""
        : ` (best achievable: ${decision.best_achievable})`;
    return [
      `- \`${node_id}\` ${title} — ${kind}: ${decision.constraint}${best}`,
    ];
  });
  return lines.length === 0 ? ["None."] : lines;
};

const sourceLines = (nodes: readonly InventionNode[]): string[] => {
  const sources = nodes.flatMap((node) => node.knowledge?.sources ?? []);
  const count = (basis: string) =>
    sources.filter((source) => source.basis === basis).length;
  const cited = sources.filter((s) => s.evidence_id !== undefined).length;
  return [
    `- observed: ${count("observed")}, derived: ${count("derived")}, inferred: ${count("inferred")}`,
    `- citing evidence_id: ${cited}`,
  ];
};

const historyLines = (events: readonly InventionEvent[]): string[] => {
  const first = events[0];
  const last = events[events.length - 1];
  if (first === undefined || last === undefined) return ["- No events."];
  const builds = events.filter((e) => e.command.kind === "record_build");
  const failed = builds.filter(
    (e) => e.command.kind === "record_build" && !e.command.outcome.passed,
  );
  return [
    `- ${events.length} events, ${builds.length} builds, ${failed.length} failed`,
    `- first ${first.at}, last ${last.at}`,
  ];
};

/** Deterministic Markdown report: goal, verdict, progress, tree, constraints, knowledge sources and optional history. */
export const inventionReport = (
  ledger: InventionLedger,
  statuses: Statuses,
  events?: readonly InventionEvent[],
): string => {
  const nodes = nodesOf(ledger);
  const verdict = inventionVerdict(ledger, statuses);
  const progress = inventionProgress(ledger, statuses);
  const constraints =
    verdict.constraints.length === 0
      ? ""
      : ` (${verdict.constraints.join("; ")})`;
  const bom = billOfMaterials(ledger, statuses);
  const sections = [
    [
      `# ${ledger.name}`,
      "",
      ledger.nodes["1"]?.goal ?? "",
      "",
      `Verdict: ${verdict.kind}${constraints}`,
      `Progress: ${progress.complete}/${progress.nodes} nodes complete, ${progress.built_loc}/${progress.estimated_loc} lines built`,
    ],
    ["## Tree", "", ...treeLines(nodes, statuses)],
    ["## Constraints", "", ...constraintLines(nodes)],
    ...(bom.length === 0
      ? []
      : [["## Bill of materials", "", ...bomMarkdown(bom)]]),
    ["## Knowledge sources", "", ...sourceLines(nodes)],
    ...(events === undefined
      ? []
      : [["## History", "", ...historyLines(events)]]),
  ];
  return `${sections.map((lines) => lines.join("\n")).join("\n\n")}\n`;
};
