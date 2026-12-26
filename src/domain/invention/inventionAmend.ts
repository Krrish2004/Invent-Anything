import { z } from "zod";
import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  builtLeafDecision,
  leafPaths,
  refuseOwnedElsewhere,
  refuseUnrunnable,
  unlisted,
} from "./inventionAmendLeaf.js";
import * as L from "./inventionLedger.js";
import type {
  InventionDecision,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { findNode, reviseLedger, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import { checkNamedPaths } from "./inventionNamedPaths.js";
import { dependencyViolation } from "./inventionSplitRule.js";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";

const [, , { shape: unit }] = L.inventionDecisionSchema.options;

/** The `amend` decision of a decide request: change the decision of a leaf that IA builds, and keep the node, its id and every dependent. */
export const amendDecisionSchema = z.strictObject({
  kind: z.literal("amend"),
  reason: L.inventionText(2000).describe(
    "Why the decision changes; it is logged with the event.",
  ),
  interface: unit.interface
    .exactOptional()
    .describe("The new exported names and signatures; omit to keep them."),
  approach: unit.approach
    .exactOptional()
    .describe("The new account of how the unit works; omit to keep it."),
  test_plan: unit.test_plan
    .exactOptional()
    .describe("The new cases the tests must cover; omit to keep them."),
  estimated_loc: unit.estimated_loc
    .exactOptional()
    .describe(
      `The new estimated non-blank lines, 1 to ${L.INVENTION_NODE_LOC_LIMIT}.`,
    ),
  test_command: inventionTestCommandSchema
    .exactOptional()
    .describe("The new test command: the executable first, no shell."),
  add_files: z
    .array(L.inventionText(1024))
    .min(1)
    .max(16)
    .exactOptional()
    .describe(
      "Workspace-relative paths to add to the leaf's planned files; no other node may plan or have built them.",
    ),
  add_depends_on: z
    .array(L.inventionNodeIdSchema)
    .min(1)
    .max(8)
    .exactOptional()
    .describe("Ids of earlier nodes to add to the leaf's depends_on."),
  rebuild: z
    .boolean()
    .default(true)
    .describe(
      "True clears the recorded build: the leaf is built again against the amended decision, on the files it has, and its dependents are verified again after it. False keeps the build, for an amend that only records what the files already do.",
    ),
});

/** The parsed `amend` decision. */
export type InventionAmendInput = z.output<typeof amendDecisionSchema>;

type Buildable = Extract<InventionDecision, { kind: "buildable" }>;

const MOVE = "amended";

/** The fields that change a decision; an amend gives at least one of them. */
const CHANGING = [
  "interface",
  "approach",
  "test_plan",
  "estimated_loc",
  "test_command",
  "add_files",
  "add_depends_on",
] as const;

/**
 * The decision an amend leaves: the old one with the given fields replaced and the new files and
 * dependencies appended once. With `rebuild` the files of the build that is cleared join the planned
 * files, so that the leaf still owns what it built and is built again on those files.
 */
const amendedDecision = (
  node: InventionNode,
  decision: Buildable,
  input: InventionAmendInput,
): Buildable => {
  const planned = decision.files ?? [];
  const built = input.rebuild ? (node.build?.files ?? []) : [];
  const more = [...built.map((file) => file.path), ...(input.add_files ?? [])];
  const files = [...planned, ...unlisted(planned, more)];
  const dependsOn = decision.depends_on;
  return {
    ...decision,
    ...(input.interface !== undefined && { interface: input.interface }),
    ...(input.approach !== undefined && { approach: input.approach }),
    ...(input.test_plan !== undefined && { test_plan: input.test_plan }),
    ...(input.estimated_loc !== undefined && {
      estimated_loc: input.estimated_loc,
    }),
    ...(input.test_command !== undefined && {
      test_command: [...input.test_command],
    }),
    depends_on: [
      ...dependsOn,
      ...unlisted(dependsOn, input.add_depends_on ?? []),
    ],
    ...(files.length > 0 && { files }),
  };
};

/**
 * Change the decision of a leaf that IA builds, in place: the node, its id, its knowledge and every
 * `depends_on` that names it stay. With `rebuild` the recorded build is cleared, so the leaf is ready
 * to build again and its dependents wait for it; without it the build stays. One revision. No check
 * of a new decision runs here (see {@link amendGuard}): event replay applies this function too.
 */
export const amendNode = (
  ledger: InventionLedger,
  node: InventionNode,
  input: InventionAmendInput,
): Result<InventionLedger, InventionViolation> => {
  const id = node.node_id;
  const leaf = builtLeafDecision(node, MOVE);
  if (!leaf.ok) return leaf;
  if (!CHANGING.some((field) => input[field] !== undefined))
    return violation(
      "not_buildable",
      id,
      "An amend must change something: give at least one field besides reason.",
    );
  const decision = amendedDecision(node, leaf.value, input);
  const checked = dependencyViolation(ledger, id, decision.depends_on);
  if (!checked.ok) return checked;
  const build = input.rebuild ? null : node.build;
  return ok(reviseLedger(ledger, [{ ...node, decision, build }]));
};

/**
 * The checks of a NEW amend, run where a new decision arrives and never in replay (the shape of
 * `newDecisionGuard`): a path it adds may belong to no other node; its test command must be one
 * that can be spawned; and when it changes the interface, the approach or the files, the amended
 * leaf may name no file of a node that is not upstream of it, given the amended `depends_on`.
 */
export const amendGuard =
  (nodeId: string, input: InventionAmendInput) =>
  (ledger: InventionLedger): Result<null, InventionViolation> => {
    const found = findNode(ledger, nodeId);
    const leaf = found.ok ? builtLeafDecision(found.value, MOVE) : found;
    // A node that is missing or cannot be amended passes: the decision itself refuses it.
    if (!found.ok || !leaf.ok) return ok(null);
    const node = found.value;
    const added = unlisted(leafPaths(node), input.add_files ?? []);
    const owned = refuseOwnedElsewhere(ledger, nodeId, added);
    if (!owned.ok) return owned;
    const runnable = refuseUnrunnable(nodeId, input.test_command);
    if (!runnable.ok) return runnable;
    // An amend that touches nothing the check reads cannot make the leaf name a new file.
    const untouched =
      input.interface === undefined &&
      input.approach === undefined &&
      input.add_files === undefined;
    if (untouched) return ok(null);
    const amended = amendedDecision(node, leaf.value, input);
    return checkNamedPaths(ledger, node, amended);
  };
