import { posix } from "node:path";

import { ok } from "../result.js";
import type { Result } from "../result.js";
import { upstreamClosure } from "./inventionBuildAdmission.js";
import {
  checkNestedDecision,
  type NestedDecision,
} from "./inventionNestedGuard.js";
import { nestedOwnerOf } from "./inventionNested.js";
import { unsafeTestCommandReason } from "./inventionTestCommandGuard.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";

/** A path token ending in a source extension; `S` and `s` are assembly and `ld` is a linker script. */
const PATH_PATTERN = /[\w./-]+\.(?:m?[jt]sx?|c|h|py|go|rs|S|s|ld)\b/gu;

/** File paths named in a text; only tokens with a slash count. */
export const namedPaths = (text: string): readonly string[] =>
  (text.match(PATH_PATTERN) ?? []).filter((path) => path.includes("/"));

const clean = (path: string): string => posix.normalize(path);

/** A `./` or `../` path resolves against each planned file's folder; others are workspace-relative. */
const candidatesOf = (
  path: string,
  files: readonly string[],
): readonly string[] => {
  if (!path.startsWith("./") && !path.startsWith("../")) return [clean(path)];
  const folders =
    files.length === 0 ? [""] : files.map((f) => posix.dirname(f));
  return [...new Set(folders.map((folder) => clean(posix.join(folder, path))))];
};

const ownedPaths = (other: InventionNode): readonly string[] => [
  ...(other.decision?.kind === "buildable" ? (other.decision.files ?? []) : []),
  ...(other.build?.files.map((built) => built.path) ?? []),
];

const ownerNode = (
  ledger: InventionLedger,
  node: InventionNode,
  target: string,
): InventionNode | undefined => {
  const owner = Object.values(ledger.nodes).find(
    (other) =>
      other.node_id !== node.node_id &&
      ownedPaths(other).some((owned) => clean(owned) === target),
  );
  if (owner !== undefined) return owner;
  const id = nestedOwnerOf(ledger, target, node.node_id);
  return id === undefined ? undefined : ledger.nodes[id];
};

/** What a new buildable decision says about itself, before it is applied. */
export interface NewLeaf {
  readonly interface: string;
  readonly approach: string;
  readonly files?: readonly string[];
  readonly depends_on: readonly string[];
}

/**
 * True when the owner is built before a leaf that declares `dependsOn`: it is one of them, or in
 * the upstream closure of one (a split brings its children). The submit-time import audit uses
 * the same closure over the stored decision.
 */
export const isUpstreamGiven = (
  ledger: InventionLedger,
  dependsOn: readonly string[],
  ownerId: string,
): boolean =>
  dependsOn.some(
    (id) => id === ownerId || upstreamClosure(ledger, id).includes(ownerId),
  );

/**
 * The check a NEW decision passes before it is applied: every file its title, interface or
 * approach names that another node owns must belong to a node upstream of the leaf, given the
 * decision's own `depends_on`. Only the planner and the decide tool run it; event replay and
 * adoption apply decisions without it, so old ledgers keep loading.
 */
export const newDecisionGuard =
  (
    nodeId: string,
    decision: NestedDecision &
      Partial<NewLeaf> & { readonly test_command?: readonly string[] },
  ) =>
  (ledger: InventionLedger): Result<null, InventionViolation> => {
    const node = ledger.nodes[nodeId];
    if (node === undefined) return ok(null);
    if (
      decision.test_command !== undefined &&
      ["buildable", "split", "integration"].includes(decision.kind)
    ) {
      const reason = unsafeTestCommandReason(decision.test_command);
      if (reason !== undefined)
        return violation("unsafe_test_command", nodeId, reason);
    }
    const checked = checkNestedDecision(ledger, node, decision);
    if (!checked.ok) return checked;
    return decision.kind === "buildable"
      ? checkNamedPaths(ledger, node, {
          interface: decision.interface ?? "",
          approach: decision.approach ?? "",
          ...(decision.files !== undefined && { files: decision.files }),
          depends_on: decision.depends_on ?? [],
        })
      : ok(null);
  };

/** Refuse a new leaf that uses another node's file without depending on that node. */
export const checkNamedPaths = (
  ledger: InventionLedger,
  node: InventionNode,
  leaf: NewLeaf,
): Result<null, InventionViolation> => {
  const files = leaf.files ?? [];
  const own = new Set(files.map(clean));
  const text = `${node.title}\n${leaf.interface}\n${leaf.approach}`;
  for (const path of namedPaths(text)) {
    const candidates = candidatesOf(path, files);
    if (candidates.some((target) => own.has(target))) continue;
    for (const target of candidates) {
      const owner = ownerNode(ledger, node, target);
      if (owner === undefined) continue;
      if (isUpstreamGiven(ledger, leaf.depends_on, owner.node_id)) continue;
      return violation(
        "undeclared_dependency",
        node.node_id,
        `This leaf uses ${target}, which node ${owner.node_id} owns; add ${owner.node_id} to depends_on (it is built first), or give this leaf its own file.`,
      );
    }
  }
  return ok(null);
};
