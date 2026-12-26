import {
  INVENTION_NODE_LOC_LIMIT,
  type InventionLedger,
  type InventionNode,
} from "./inventionLedger.js";
import { billOfMaterials, bomMarkdown } from "./inventionBillOfMaterials.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { preOrder } from "./inventionTreeShape.js";
import { inventionVerdict } from "./inventionVerdict.js";

type Statuses = ReadonlyMap<string, InventionNodeStatus>;

const GLUE_LIMIT = 60;
const FENCE = "```";

const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

const plannedFiles = (node: InventionNode): readonly string[] =>
  node.decision?.kind === "buildable" ? (node.decision.files ?? []) : [];

const filesOf = (node: InventionNode): readonly string[] =>
  node.build === null
    ? plannedFiles(node)
    : node.build.files.map((file) => file.path);

const dependsOf = (node: InventionNode): readonly string[] =>
  node.decision?.kind === "split" || node.decision?.kind === "buildable"
    ? (node.decision.depends_on ?? [])
    : [];

const detailOf = (node: InventionNode): string => {
  if (node.decision?.kind === "split") {
    if (node.decision.integration === "none") return "integration: none";
    const glue = oneLine(node.decision.glue);
    return glue.length > GLUE_LIMIT ? `${glue.slice(0, GLUE_LIMIT)}...` : glue;
  }
  return filesOf(node).join(", ") || "-";
};

const row = (cells: readonly string[], widths: readonly number[]): string =>
  cells
    .map((cell, index) => cell.padEnd(widths[index] ?? 0))
    .join("  ")
    .trimEnd();

const treeBlock = (
  nodes: readonly InventionNode[],
  statuses: Statuses,
): string[] => {
  const rows = nodes.map((node) => [
    node.node_id,
    oneLine(node.title),
    node.decision?.kind === "split" ? "split" : "leaf",
    detailOf(node),
    statuses.get(node.node_id) ?? "needs_knowledge",
  ]);
  const widths = [0, 1].map((column) =>
    Math.max(...rows.map((cells) => cells[column]?.length ?? 0)),
  );
  return [FENCE, ...rows.map((cells) => row(cells, widths)), FENCE];
};

const knowledgeLines = (node: InventionNode): string[] =>
  node.knowledge === null
    ? ["- Knowledge: not recorded"]
    : [
        `- What it is: ${node.knowledge.what_it_is}`,
        `- What it does: ${node.knowledge.what_it_does}`,
        ...(node.knowledge.how_it_works === undefined
          ? []
          : [`- How it works: ${node.knowledge.how_it_works}`]),
      ];

const decisionLines = (node: InventionNode): string[] => {
  const decision = node.decision;
  if (decision === null) return ["- Decision: not made"];
  switch (decision.kind) {
    case "split":
      return [
        `- Decision: split`,
        `  - Glue: ${decision.glue}`,
        `  - Integration: ${decision.integration ?? "tests"}`,
      ];
    case "buildable":
      return [
        `- Decision: buildable, about ${decision.estimated_loc} lines`,
        `  - Interface: ${decision.interface}`,
        `  - Approach: ${decision.approach}`,
        `  - Test plan: ${decision.test_plan}`,
      ];
    case "atomic_fact":
      return [
        `- Decision: atomic fact`,
        `  - Statement: ${decision.statement}`,
      ];
    case "blocked":
      return [
        `- Decision: blocked`,
        `  - Constraint: ${decision.constraint}`,
        `  - Unblock condition: ${decision.unblock_condition ?? "none"}`,
      ];
  }
};

const buildLines = (node: InventionNode, status: string): string[] => {
  const build = node.build;
  if (build === null) {
    const planned = plannedFiles(node);
    return [
      `- Planned files: ${planned.join(", ") || "none"}`,
      `- Build: ${status}, not built`,
    ];
  }
  const parts = [
    `${build.passed ? "passed" : "failed"}`,
    `${build.loc} lines`,
    ...(build.loc > INVENTION_NODE_LOC_LIMIT ? ["spill"] : []),
    ...(build.mutation === undefined
      ? []
      : [
          `mutation ${build.mutation.killed}/${build.mutation.mutants}` +
            (build.mutation.mutants === 0
              ? ""
              : ` (${(build.mutation.killed / build.mutation.mutants).toFixed(2)})`),
        ]),
  ];
  return [
    `- Files: ${filesOf(node).join(", ") || "none"}`,
    `- Tests: ${build.test_files.map((file) => file.path).join(", ") || "none"}`,
    `- Build: ${status}, ${parts.join(", ")}`,
  ];
};

const architectureSources = (node: InventionNode): string[] => {
  const decision = node.decision;
  const sources = [
    ...(node.knowledge?.sources ?? []),
    ...(decision?.kind === "atomic_fact" ? decision.sources : []),
  ];
  return [
    ...(decision?.kind === "buildable" && decision.prior_art !== undefined
      ? [`- Prior art: ${decision.prior_art}`]
      : []),
    ...new Set(
      sources.map(
        (source) =>
          `- ${source.basis}: ${source.reference}${source.evidence_id === undefined ? "" : ` (${source.evidence_id})`}`,
      ),
    ),
  ];
};

const section = (
  node: InventionNode,
  statuses: Statuses,
  architecture: boolean,
): string[] => {
  const status = statuses.get(node.node_id) ?? "needs_knowledge";
  return [
    `### ${node.node_id} ${oneLine(node.title)}`,
    "",
    `- Goal: ${node.goal}`,
    ...knowledgeLines(node),
    ...(architecture ? architectureSources(node) : []),
    ...decisionLines(node),
    `- Depends on: ${dependsOf(node).join(", ") || "none"}`,
    ...buildLines(node, status),
    "",
  ];
};

const bomSection = (ledger: InventionLedger, statuses: Statuses): string[] => {
  const table = bomMarkdown(billOfMaterials(ledger, statuses));
  return table.length === 0 ? [] : ["## Bill of materials", "", ...table, ""];
};

/** Renders the invention as a deterministic Markdown plan: header, tree block and one section per node. */
export const inventionPlanMarkdown = (
  ledger: InventionLedger,
  statuses: Statuses,
  architecture?: {
    ready: boolean;
    next: { action: string; node_id: string; reason: string };
  },
): string => {
  const nodes = preOrder(ledger.nodes).flatMap((id) =>
    Object.hasOwn(ledger.nodes, id) ? [ledger.nodes[id] as InventionNode] : [],
  );
  const goal = ledger.nodes["1"]?.goal ?? "";
  return [
    `# ${oneLine(ledger.name)} ${architecture ? "architecture" : "plan"}`,
    ...(architecture
      ? [
          "",
          `Ledger revision ${ledger.revision} · ${architecture.ready ? "Design ready" : "Design incomplete"}`,
          "",
          `Next · ${architecture.next.action} · ${architecture.next.node_id} — ${architecture.next.reason}`,
        ]
      : []),
    "",
    `Goal: ${goal}`,
    "",
    `Verdict: ${inventionVerdict(ledger, statuses).kind}`,
    "",
    "## Tree",
    "",
    ...treeBlock(nodes, statuses),
    "",
    ...bomSection(ledger, statuses),
    "## Nodes",
    "",
    ...nodes.flatMap((node) =>
      section(node, statuses, architecture !== undefined),
    ),
  ]
    .join("\n")
    .trimEnd()
    .concat("\n");
};
