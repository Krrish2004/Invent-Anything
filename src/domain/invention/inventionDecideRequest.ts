import { z } from "zod";
import { amendDecisionSchema } from "./inventionAmend.js";
import { splitInPlaceSchema } from "./inventionSplitInPlace.js";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";
import * as F from "./inventionRequestFields.js";
import type { InventionDecisionInput } from "./inventionDecision.js";
import * as L from "./inventionLedger.js";
import { unrunnableTestCommandReason } from "./inventionRunnableTestCommand.js";
import { testOnlyLeafReason } from "./inventionTestOnlyLeaf.js";

const [{ shape: split }, { shape: fact }, { shape: unit }, { shape: blocked }] =
  L.inventionDecisionSchema.options;

/** Input of the tool that decides how a node is split, ended or reopened. */
export const decideInventionNodeInputSchema = z.strictObject({
  workspace: F.workspace,
  node_id: F.nodeId,
  expected_revision: F.expectedRevision,
  decision: z
    .discriminatedUnion("kind", [
      z.strictObject({
        ...split,
        glue: split.glue.describe("How the two children join into this node."),
        children: z.array(F.child).length(2).describe("Exactly two children."),
        depends_on: F.dependsOn,
      }),
      z.strictObject({
        ...fact,
        statement: fact.statement.describe("The fact that already holds."),
        sources: F.sources,
      }),
      z.strictObject({
        ...unit,
        interface: unit.interface.describe("Exported names and signatures."),
        approach: unit.approach.describe("How the unit works internally."),
        test_plan: unit.test_plan.describe("Cases the tests must cover."),
        estimated_loc: unit.estimated_loc.describe(
          `Non-blank lines, 1 to ${L.INVENTION_NODE_LOC_LIMIT}; split if more.`,
        ),
        depends_on: F.dependsOn,
        files: unit.files.describe(
          "Workspace-relative paths the node will implement, so imports of them can be ordered.",
        ),
        prior_art: unit.prior_art.describe(
          "Existing library or code searched for and why it was or was not reused.",
        ),
        reuses: unit.reuses.describe(
          "A catalog entry this node vendors unchanged; its files must keep the entry's digests.",
        ),
        existing: unit.existing.describe(
          "Open-source software that already does this node's job (package, git project, tool or image), pinned not built; give no files.",
        ),
        mounts: unit.mounts.describe(
          "A complete subtree of another invention's workspace this node mounts; its digest must stay equal.",
        ),
      }),
      z.strictObject({
        ...blocked,
        constraint: blocked.constraint.describe(
          "The named constraint blocking it.",
        ),
        unblock_condition: blocked.unblock_condition
          .default(null)
          .describe("What would lift the constraint, or null."),
        invariant: blocked.invariant
          .default(false)
          .describe(
            "True only for a named law that forbids it; otherwise the constraint is contingent and must be decomposed.",
          ),
        best_achievable: blocked.best_achievable.describe(
          "What can still be achieved within the law.",
        ),
      }),
      z.strictObject({
        kind: z.literal("regroup"),
        title: L.inventionText(200).describe("Title of the merged node."),
        goal: L.inventionText(4000).describe("Goal of the merged node."),
        glue: L.inventionText(4000).describe(
          "How the merged node and the second child join.",
        ),
        what_it_is: L.inventionText(4000).describe("What the subject is."),
        what_it_does: L.inventionText(4000).describe("What the subject does."),
        how_it_works: L.inventionText(4000)
          .exactOptional()
          .describe("How it works or will be built."),
        sources: F.sources.refine(
          (sources) =>
            sources.every((source) => source.evidence_id === undefined),
          "Use record_invention_knowledge with an evidence bundle to attach evidence IDs after regrouping.",
        ),
        second: F.child,
      }),
      z.strictObject({
        kind: z.literal("swap"),
        with: F.nodeId.describe("The node whose subtree trades places."),
      }),
      z.strictObject({
        kind: z.literal("integration"),
        test_command: inventionTestCommandSchema.exactOptional(),
        integration: z
          .enum(["none", "tests"])
          .describe(
            "none: the split completes when its children do; tests: it needs its own build.",
          ),
      }),
      z.strictObject({ kind: z.literal("reopen") }),
      amendDecisionSchema,
      splitInPlaceSchema,
    ])
    .superRefine((decision, ctx) => {
      const command =
        "test_command" in decision ? decision.test_command : undefined;
      const reason =
        command === undefined
          ? undefined
          : unrunnableTestCommandReason(command);
      if (reason !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: reason,
          path: ["test_command"],
        });
      }
      if (decision.kind === "buildable") {
        const testOnly = testOnlyLeafReason(
          decision.files,
          decision.depends_on,
        );
        if (testOnly !== undefined)
          ctx.addIssue({ code: "custom", message: testOnly, path: ["files"] });
      }
    })
    .describe(
      "Chosen by kind; reopen discards the node's decision and build; regroup restructures the split; swap exchanges two subtrees; integration sets whether a split needs its own build; amend changes a leaf's contract while retaining dependents; split_in_place gives its files to two children.",
    ),
});

/** The parsed decision of a decide request. */
export type DecideRequestDecision = z.output<
  typeof decideInventionNodeInputSchema
>["decision"];

/** Turn a parsed decision into the domain's input; regroup's flat knowledge fields become `knowledge`. */
export const decisionInputOf = (
  decision: DecideRequestDecision,
): InventionDecisionInput => {
  if (decision.kind !== "regroup") return decision;
  const { what_it_is, what_it_does, how_it_works, sources, ...rest } = decision;
  return {
    ...rest,
    knowledge: {
      what_it_is,
      what_it_does,
      sources,
      ...(how_it_works === undefined ? {} : { how_it_works }),
    },
  };
};
