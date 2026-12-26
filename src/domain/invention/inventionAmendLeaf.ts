import { ok } from "../result.js";
import type { Result } from "../result.js";
import { fileOwnerLookup } from "./inventionFileOwners.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { unrunnableTestCommandReason } from "./inventionRunnableTestCommand.js";

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

/** What a decided node is when it is no buildable leaf, as a refusal says it. */
const OTHER_KINDS = {
  split: "a split",
  atomic_fact: "an atomic fact",
  blocked: "blocked",
} as const;

/** A path without a leading `./`, the form in which a recorded build gives every path. */
export const plainPath = (path: string): string =>
  path.replace(/^(?:\.\/)+/u, "");

/** The entries of `added` that `known` lacks, each once and as written; `./x` and `x` are one path. */
export const unlisted = (
  known: readonly string[],
  added: readonly string[],
): string[] => {
  const seen = new Set(known.map(plainPath));
  return added.filter((entry) => {
    const plain = plainPath(entry);
    const fresh = !seen.has(plain);
    seen.add(plain);
    return fresh;
  });
};

/**
 * The decision of a leaf that IA builds itself. Any other node is refused with what it is and the
 * `move` it cannot take (`amended`, `split in place`): an undecided node, a split, a fact, a blocked
 * node, and a leaf that is pinned, mounted or reused, whose files IA does not write.
 */
export const builtLeafDecision = (
  node: InventionNode,
  move: string,
): Result<Buildable, InventionViolation> => {
  const { decision, node_id: id } = node;
  const refuse = (what: string) =>
    violation(
      "not_buildable",
      id,
      `Node ${id} is ${what}; only a buildable leaf that IA builds can be ${move}.`,
    );
  if (decision === null) return refuse("undecided");
  if (decision.kind !== "buildable") return refuse(OTHER_KINDS[decision.kind]);
  if (decision.existing !== undefined) return refuse("an existing leaf");
  if (decision.mounts !== undefined) return refuse("a mounted leaf");
  if (decision.reuses !== undefined)
    return refuse("a leaf reused from a catalog");
  return ok(decision);
};

/** Every path of a leaf: its planned files, then the files and the test files of its build, each once. */
export const leafPaths = (node: InventionNode): string[] => {
  const { decision, build } = node;
  const planned = decision?.kind === "buildable" ? (decision.files ?? []) : [];
  const built = [...(build?.files ?? []), ...(build?.test_files ?? [])];
  return unlisted([], [...planned, ...built.map((file) => file.path)]);
};

/** Refuse the first of the paths that another node owns: it plans it, built it, or holds it in the folder of a nested invention. */
export const refuseOwnedElsewhere = (
  ledger: InventionLedger,
  nodeId: string,
  paths: readonly string[],
): Result<null, InventionViolation> => {
  const ownerOf = fileOwnerLookup(ledger);
  for (const path of paths) {
    const owner = ownerOf(path) ?? ownerOf(plainPath(path));
    if (owner !== undefined && owner.id !== nodeId)
      return violation(
        "file_owned_elsewhere",
        nodeId,
        `Path ${path} belongs to node ${owner.id}; give this leaf only paths that no other node plans or built.`,
      );
  }
  return ok(null);
};

/** Refuse a test command that cannot be spawned as written, with the reason; no command is fine. */
export const refuseUnrunnable = (
  nodeId: string,
  command: readonly string[] | undefined,
): Result<null, InventionViolation> => {
  const reason =
    command === undefined ? undefined : unrunnableTestCommandReason(command);
  if (reason !== undefined) return violation("not_buildable", nodeId, reason);
  const unsafe =
    command === undefined ? undefined : unsafeTestCommandReason(command);
  return unsafe === undefined
    ? ok(null)
    : violation("unsafe_test_command", nodeId, unsafe);
};
import { unsafeTestCommandReason } from "./inventionTestCommandGuard.js";
