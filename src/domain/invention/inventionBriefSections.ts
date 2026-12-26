import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { describeExistingSource } from "./inventionExisting.js";
import { nestedSourceOf } from "./inventionNested.js";
import { nestedUpstreamLine } from "./inventionNestedBrief.js";
import { upstreamIdsOf } from "./inventionStatus.js";
import type { InventionNodeStatus } from "./inventionStatus.js";

const field = (label: string, value: string | undefined): string[] =>
  value === undefined ? [] : [`- ${label}: ${value}`];

const idList = (ids: readonly string[] | undefined): string | undefined =>
  ids === undefined || ids.length === 0 ? undefined : ids.join(", ");

/** Markdown of the node's title, id, goal and knowledge with sources. */
export const briefNodeSection = (node: InventionNode): string => {
  const known = node.knowledge;
  const knowledge =
    known === null
      ? ["No knowledge recorded."]
      : [
          ...field("What it is", known.what_it_is),
          ...field("What it does", known.what_it_does),
          ...field("How it works", known.how_it_works),
          "Sources:",
          ...known.sources.map((s) => `- ${s.basis}: ${s.reference}`),
        ];
  return [
    `# Node ${node.node_id}: ${node.title}`,
    `## Goal\n\n${node.goal}`,
    ["## Knowledge", ...knowledge].join("\n"),
  ].join("\n\n");
};

const decisionLines = (decision: InventionDecision): string[] => {
  switch (decision.kind) {
    case "split":
      return [
        ...field("Glue", decision.glue),
        ...field("Depends on", idList(decision.depends_on)),
      ];
    case "atomic_fact":
      return field("Statement", decision.statement);
    case "buildable":
      return [
        ...field("Interface", decision.interface),
        ...field("Approach", decision.approach),
        ...field("Test plan", decision.test_plan),
        ...field("Estimated lines", String(decision.estimated_loc)),
        ...field("Depends on", idList(decision.depends_on)),
        ...field("Planned files", idList(decision.files)),
        ...field(
          "Existing software",
          decision.existing === undefined
            ? undefined
            : `${describeExistingSource(decision.existing.source)}; pinned, not built`,
        ),
        ...field("Prior art", decision.prior_art),
      ];
    case "blocked":
      return [
        ...field("Constraint", decision.constraint),
        ...field("Unblock condition", decision.unblock_condition ?? "none"),
        ...field(
          "Invariant",
          decision.invariant === undefined
            ? undefined
            : decision.invariant
              ? "yes"
              : "no",
        ),
        ...field("Best achievable", decision.best_achievable),
      ];
  }
};

/** Markdown of the node's decision fields, including prior art and dependencies. */
export const briefDecisionSection = (node: InventionNode): string => {
  const { decision } = node;
  const lines =
    decision === null
      ? ["No decision recorded."]
      : [`- Kind: ${decision.kind}`, ...decisionLines(decision)];
  return ["## Decision", lines.join("\n")].join("\n\n");
};

/** Markdown listing each upstream node's id, title, status and recorded files. */
export const briefUpstreamSection = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
  node: InventionNode,
): string => {
  const rows = upstreamIdsOf(node).map((id) => {
    const upstream = Object.hasOwn(ledger.nodes, id)
      ? ledger.nodes[id]
      : undefined;
    if (upstream === undefined) return `- \`${id}\` (missing)`;
    const label = `- \`${id}\` ${upstream.title} (${statuses.get(id) ?? "unknown"})`;
    const nested = nestedSourceOf(upstream);
    if (nested !== undefined)
      return `${label}: ${nestedUpstreamLine(nested.path)}`;
    const paths = [
      ...(upstream.build?.files ?? []),
      ...(upstream.build?.test_files ?? []),
    ].map((file) => file.path);
    const source =
      upstream.decision?.kind === "buildable"
        ? upstream.decision.existing?.source
        : undefined;
    const fallback =
      source?.kind === "file"
        ? describeExistingSource(source)
        : "no files recorded";
    const files = paths.length === 0 ? fallback : paths.join(", ");
    return `${label}: ${files}`;
  });
  return [
    "## Upstream nodes",
    rows.length === 0 ? "None." : rows.join("\n"),
  ].join("\n\n");
};
