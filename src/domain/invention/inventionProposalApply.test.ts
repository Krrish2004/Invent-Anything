import { describe, expect, it } from "vitest";
import { applyProposal } from "./inventionProposalApply.js";
import { applyInventionCommand } from "./inventionMethod.js";
import { proposeInventionTree } from "./inventionProposal.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const proposal = proposeInventionTree(
  [
    { path: "src/a.ts", loc: 40 },
    { path: "src/b.ts", loc: 300 },
    { path: "README.md", loc: 12 },
  ],
  "Recovered app",
);
const fresh = () => startInvention("Recovered app", "Rebuild the app");

const must = <T>(
  result: { ok: true; value: T } | { ok: false; error: { message: string } },
): T => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe("applyProposal", () => {
  it("yields waiting splits, ready leaves and an undecided oversized file", () => {
    const { ledger } = must(applyProposal(fresh(), proposal, "/repo"));
    const statuses = inventionStatuses(ledger);
    for (const node of proposal) {
      const expected =
        node.kind === "split"
          ? "waiting"
          : node.kind === "undecided"
            ? "needs_decision"
            : "ready_to_build";
      expect(statuses.get(node.node_id)).toBe(expected);
    }
    expect(proposal.map((n) => n.kind)).toContain("undecided");
    expect(proposal.map((n) => n.kind)).toContain("buildable");
  });

  it("records observed references into the source tree", () => {
    const { ledger } = must(applyProposal(fresh(), proposal, "/repo"));
    expect(ledger.nodes["1"]?.knowledge?.sources).toEqual([
      { basis: "observed", reference: "/repo" },
    ]);
    const leaf = proposal.find((n) => n.file === "src/a.ts");
    expect(ledger.nodes[leaf?.node_id ?? ""]?.knowledge?.sources).toEqual([
      { basis: "observed", reference: "/repo/src/a.ts" },
    ]);
  });

  it("refuses a ledger whose root already has knowledge", () => {
    const first = must(applyProposal(fresh(), proposal, "/repo"));
    const again = applyProposal(first.ledger, proposal, "/repo");
    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.error.rule).toBe("proposal_needs_fresh_invention");
    }
  });

  it("replays the returned commands to the same ledger", () => {
    const applied = must(applyProposal(fresh(), proposal, "/repo"));
    const replayed = applied.commands.reduce(
      (ledger, command) => must(applyInventionCommand(ledger, command)),
      fresh(),
    );
    expect(replayed).toEqual(applied.ledger);
  });

  it("applies nothing for an empty proposal", () => {
    const result = applyProposal(fresh(), [], "/repo");
    expect(result.ok).toBe(true);
  });

  it("maps files and depends_on onto the buildable decision", () => {
    const nodes = [
      { node_id: "1", title: "R", goal: "g", kind: "split" as const },
      {
        node_id: "1.1",
        title: "A",
        goal: "g",
        kind: "buildable" as const,
        file: "a.ts",
        files: ["a.ts", "b.ts"],
        estimated_loc: 20,
      },
      {
        node_id: "1.2",
        title: "B",
        goal: "g",
        kind: "buildable" as const,
        file: "c.ts",
        depends_on: ["1.1"],
      },
    ];
    const { ledger } = must(applyProposal(fresh(), nodes, "/repo"));
    const [a, b] = ["1.1", "1.2"].map((id) => ledger.nodes[id]?.decision);
    expect(a).toMatchObject({
      kind: "buildable",
      files: ["a.ts", "b.ts"],
      depends_on: [],
    });
    expect(b).toMatchObject({ kind: "buildable", depends_on: ["1.1"] });
    expect(b).not.toHaveProperty("files");
  });

  it("marks proposal splits with no glue file integration none", () => {
    const { ledger, commands } = must(
      applyProposal(fresh(), proposal, "/repo"),
    );
    const splits = proposal.filter((n) => n.kind === "split");
    expect(splits.length).toBeGreaterThan(0);
    for (const node of splits) {
      const decision = ledger.nodes[node.node_id]?.decision;
      expect(decision).toMatchObject({ kind: "split", integration: "none" });
    }
    expect(
      commands.filter(
        (c) => c.kind === "decide" && c.decision.kind === "split",
      ),
    ).toHaveLength(splits.length);
  });

  it("leaves a split that names its own file integration unset", () => {
    const nodes = [
      {
        node_id: "1",
        title: "R",
        goal: "g",
        kind: "split" as const,
        file: "glue.ts",
      },
      { node_id: "1.1", title: "A", goal: "g", kind: "buildable" as const },
      { node_id: "1.2", title: "B", goal: "g", kind: "buildable" as const },
    ];
    const { ledger } = must(applyProposal(fresh(), nodes, "/repo"));
    expect(ledger.nodes["1"]?.decision).not.toHaveProperty("integration");
  });
});
