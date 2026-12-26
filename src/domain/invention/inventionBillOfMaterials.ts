import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import type { InventionExistingSource } from "./inventionExistingSource.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { isWithinSubtree, preOrder } from "./inventionTreeShape.js";

/** One existing-software leaf of the invention. */
export type BillOfMaterialsRow = {
  readonly node_id: string;
  readonly source: InventionExistingSource;
  readonly license?: string;
  readonly pinned: boolean;
  readonly dependents: string[];
};

const dependsOf = (node: InventionNode): readonly string[] =>
  node.decision?.kind === "split" || node.decision?.kind === "buildable"
    ? (node.decision.depends_on ?? [])
    : [];

const byId = (a: string, b: string): number => {
  const [x, y] = [a.split("."), b.split(".")];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = Number(x[i] ?? -1) - Number(y[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
};

/**
 * Every existing leaf in pre-order. `pinned` is a complete node with a pin
 * build; `dependents` are the nodes whose `depends_on` names the leaf or an
 * ancestor split of it, sorted by id.
 */
export const billOfMaterials = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
): BillOfMaterialsRow[] => {
  const nodes = preOrder(ledger.nodes).map(
    (id) => ledger.nodes[id] as InventionNode,
  );
  return nodes.flatMap((node) => {
    const { decision } = node;
    if (decision?.kind !== "buildable" || decision.existing === undefined)
      return [];
    const dependents = nodes
      .filter(
        (other) =>
          other.node_id !== node.node_id &&
          dependsOf(other).some((dep) => isWithinSubtree(dep, node.node_id)),
      )
      .map((other) => other.node_id)
      .sort(byId);
    return [
      {
        node_id: node.node_id,
        source: decision.existing.source,
        ...(decision.existing.license === undefined
          ? {}
          : { license: decision.existing.license }),
        pinned:
          statuses.get(node.node_id) === "complete" &&
          node.build?.pin !== undefined,
        dependents,
      },
    ];
  });
};

/** The table cells of a row: kind, name or url, version or rev or digest, license, pinned, dependents count. */
export const bomCells = (row: BillOfMaterialsRow): string[] => {
  const { source } = row;
  const [kind, name, version] =
    source.kind === "package" || source.kind === "tool"
      ? [source.kind, source.name, source.version]
      : source.kind === "git"
        ? ["git", source.url, source.rev]
        : source.kind === "file"
          ? ["file", source.path, source.sha256]
          : source.kind === "invention"
            ? ["invention", source.path, source.runner ?? "-"]
            : ["image", source.ref, source.digest];
  return [
    kind,
    name,
    version,
    row.license ?? "-",
    row.pinned ? "yes" : "no",
    String(row.dependents.length),
  ];
};

export const BOM_HEADERS = [
  "Kind",
  "Name",
  "Version",
  "License",
  "Pinned",
  "Dependents",
] as const;

/** A Markdown table of the rows, or no lines when there are none. */
export const bomMarkdown = (rows: readonly BillOfMaterialsRow[]): string[] => {
  if (rows.length === 0) return [];
  const cell = (c: string): string => c.replaceAll("|", "\\|");
  return [
    `| ${BOM_HEADERS.join(" | ")} |`,
    `| ${BOM_HEADERS.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${bomCells(r).map(cell).join(" | ")} |`),
  ];
};
