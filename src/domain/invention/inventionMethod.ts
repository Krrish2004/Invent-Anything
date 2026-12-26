import { ok } from "../result.js";
import type { Result } from "../result.js";
import { recordBuild } from "./inventionBuild.js";
import type { InventionBuildOutcome } from "./inventionBuild.js";
import { decideNode } from "./inventionDecision.js";
import type { InventionDecisionInput } from "./inventionDecision.js";
import { addDependency } from "./inventionDepend.js";
import { insertLeaf } from "./inventionInsert.js";
import type { InventionKnowledge, InventionLedger } from "./inventionLedger.js";
import type { InventionViolation } from "./inventionModel.js";
import { recordKnowledge } from "./inventionUnderstanding.js";

/** One request to change an invention ledger: knowledge, a decision, a build or an inserted leaf. */
export type InventionCommand =
  | {
      readonly kind: "record_knowledge";
      readonly node_id: string;
      readonly knowledge: InventionKnowledge;
    }
  | {
      readonly kind: "decide";
      readonly node_id: string;
      readonly decision: InventionDecisionInput;
    }
  | {
      readonly kind: "record_build";
      readonly node_id: string;
      readonly outcome: InventionBuildOutcome;
    }
  | {
      readonly kind: "insert";
      readonly anchor: string;
      readonly side: "after" | "before";
      readonly title: string;
      readonly goal: string;
      readonly integration?: "none" | "tests";
    }
  | {
      readonly kind: "depend";
      readonly node_id: string;
      readonly on: string;
    };

/** The node a command acts on; an insert acts at its anchor. */
export const commandNodeId = (command: InventionCommand): string =>
  command.kind === "insert" ? command.anchor : command.node_id;

/** Apply one command to a ledger; a refusal names its rule and leaves the ledger unchanged. */
export const applyInventionCommand = (
  ledger: InventionLedger,
  command: InventionCommand,
): Result<InventionLedger, InventionViolation> => {
  switch (command.kind) {
    case "record_knowledge":
      return recordKnowledge(ledger, command.node_id, command.knowledge);
    case "decide":
      return decideNode(ledger, command.node_id, command.decision);
    case "record_build":
      return recordBuild(ledger, command.node_id, command.outcome);
    case "insert": {
      const inserted = insertLeaf(
        ledger,
        command.anchor,
        command.side,
        command,
      );
      return inserted.ok ? ok(inserted.value.ledger) : inserted;
    }
    case "depend":
      return addDependency(ledger, command.node_id, command.on);
  }
};
