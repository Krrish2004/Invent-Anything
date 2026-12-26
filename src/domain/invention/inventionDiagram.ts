import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import {
  INVENTION_NODE_STATUSES,
  type InventionNodeStatus,
} from "./inventionStatus.js";
import { childIdsOf, preOrder } from "./inventionTreeShape.js";

const TITLE_LIMIT = 60;

const STATUS_STYLE: Readonly<Record<InventionNodeStatus, string>> = {
  needs_knowledge: "fill:#fde68a,stroke:#b45309,color:#000",
  needs_decision: "fill:#fed7aa,stroke:#c2410c,color:#000",
  needs_resolution: "fill:#fbcfe8,stroke:#be185d,color:#000",
  blocked: "fill:#fecaca,stroke:#b91c1c,color:#000",
  waiting: "fill:#e5e7eb,stroke:#6b7280,color:#000",
  ready_to_build: "fill:#bfdbfe,stroke:#1d4ed8,color:#000",
  stale: "fill:#fef3c7,stroke:#d97706,color:#000,stroke-dasharray:4 2",
  complete: "fill:#bbf7d0,stroke:#15803d,color:#000",
};

const mermaidId = (id: string): string => `n${id.replaceAll(".", "_")}`;

const label = (node: InventionNode): string => {
  const title = node.title
    .replaceAll('"', "'")
    .replace(/\s+/gu, " ")
    .slice(0, TITLE_LIMIT);
  return `${node.node_id} ${title}`;
};

const dependenciesOf = (node: InventionNode): readonly string[] =>
  node.decision?.kind === "split" || node.decision?.kind === "buildable"
    ? (node.decision.depends_on ?? [])
    : [];

/** Renders the invention tree as a deterministic Mermaid `flowchart TD`. */
export const inventionDiagram = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
): string => {
  const ids = preOrder(ledger.nodes);
  const present = (id: string): boolean => Object.hasOwn(ledger.nodes, id);
  const nodeLines = ids.map(
    (id) => `  ${mermaidId(id)}["${label(ledger.nodes[id] as InventionNode)}"]`,
  );
  const treeEdges = ids.flatMap((id) =>
    childIdsOf(id)
      .filter(present)
      .map((child) => `  ${mermaidId(id)} --> ${mermaidId(child)}`),
  );
  const dependencyEdges = ids.flatMap((id) =>
    dependenciesOf(ledger.nodes[id] as InventionNode)
      .filter(present)
      .map((target) => `  ${mermaidId(target)} -.-> ${mermaidId(id)}`),
  );
  const classDefs = INVENTION_NODE_STATUSES.map(
    (status) => `  classDef ${status} ${STATUS_STYLE[status]}`,
  );
  const classLines = INVENTION_NODE_STATUSES.flatMap((status) => {
    const members = ids.filter(
      (id) => (statuses.get(id) ?? "needs_knowledge") === status,
    );
    return members.length === 0
      ? []
      : [`  class ${members.map(mermaidId).join(",")} ${status}`];
  });
  return [
    "flowchart TD",
    ...nodeLines,
    ...treeEdges,
    ...dependencyEdges,
    ...classDefs,
    ...classLines,
    "",
  ].join("\n");
};
