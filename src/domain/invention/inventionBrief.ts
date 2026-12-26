import { ok } from "../result.js";
import type { Result } from "../result.js";
import {
  briefDecisionSection,
  briefNodeSection,
  briefUpstreamSection,
} from "./inventionBriefSections.js";
import { briefRules } from "./inventionBriefRules.js";
import {
  compilerBuilderConventions,
  corpusTestRule,
} from "./inventionCompilerBuilderConventions.js";
import type { InventionLedger } from "./inventionLedger.js";
import { findNode, violation } from "./inventionModel.js";
import type { InventionViolation } from "./inventionModel.js";
import type { InventionNodeStatus } from "./inventionStatus.js";
import { parentIdOf } from "./inventionTreeShape.js";

const ownedElsewhere = (ledger: InventionLedger, nodeId: string): string[] =>
  Object.values(ledger.nodes)
    .filter((other) => other.node_id !== nodeId)
    .flatMap((other) => [
      ...(other.build?.files ?? []),
      ...(other.build?.test_files ?? []),
    ])
    .map((file) => file.path);

/** The parent's glue as a brief section, when the parent is a split. */
export const parentGlue = (
  ledger: InventionLedger,
  nodeId: string,
): string[] => {
  const parentId = parentIdOf(nodeId);
  const parent = parentId === null ? undefined : findNode(ledger, parentId);
  const decision = parent?.ok ? parent.value.decision : null;
  return decision?.kind === "split"
    ? [`## Parent glue (node ${parentId})\n\n${decision.glue}`]
    : [];
};

/** The self-contained Markdown brief a builder works from, or why none exists. */
export const inventionBrief = (
  ledger: InventionLedger,
  statuses: ReadonlyMap<string, InventionNodeStatus>,
  nodeId: string,
  workspace: string,
): Result<string, InventionViolation> => {
  const found = findNode(ledger, nodeId);
  if (!found.ok) return found;
  const node = found.value;
  const { decision } = node;
  if (decision === null)
    return violation("not_decided", nodeId, `Node ${nodeId} has no decision.`);
  const { kind } = decision;
  if (kind !== "split" && kind !== "buildable")
    return violation("not_buildable", nodeId, `Node ${nodeId} is ${kind}.`);
  const testCommand = decision.test_command;
  return ok(
    [
      briefNodeSection(node),
      briefDecisionSection(node),
      ...parentGlue(ledger, nodeId),
      briefUpstreamSection(ledger, statuses, node),
      compilerBuilderConventions({
        name: ledger.name,
        goal: ledger.nodes["1"]?.goal ?? "",
        files: decision.kind === "buildable" ? (decision.files ?? []) : [],
        ...(testCommand !== undefined && { testCommand }),
      }),
      briefRules({
        workspace,
        nodeId,
        kind,
        ownedElsewhere: ownedElsewhere(ledger, nodeId),
        ...(corpusTestRule(testCommand) !== undefined && {
          corpusTested: true,
        }),
      }),
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
};
