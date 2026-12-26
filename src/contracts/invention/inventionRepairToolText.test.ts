import { describe, expect, it } from "vitest";

import { repairInventionInputSchema } from "../../domain/invention/inventionRepairRequests.js";
import { REPAIR_INVENTION_TEXT } from "./inventionRepairToolText.js";

describe("repair_invention tool text", () => {
  it("has valid titled examples, with the preview first", () => {
    for (const example of REPAIR_INVENTION_TEXT.examples) {
      expect(example.title.trim()).not.toBe("");
      expect(
        repairInventionInputSchema.safeParse(example.input).success,
        example.title,
      ).toBe(true);
    }
    const first = REPAIR_INVENTION_TEXT.examples[0];
    expect(repairInventionInputSchema.parse(first?.input).apply).toBe(false);
  });

  it("documents the steps, the builder, what IA enforces, the caps and the result", () => {
    for (const word of [
      "run each failing test once more to have its output",
      "rank the built leaves upstream of it as suspects",
      "until the failing command passes",
      ".ia/config.json",
      "not a sandbox",
      "user's permissions",
      "source and the tests of the listed leaves only",
      "restores the failing node's own test files",
      "nonzero exit code",
      "timeout, cancellation, runner error or missing exit code",
      "Unattributed new files stop the repair of that node",
      "leaves them in place and names them in `reason`",
      "preserves other nodes' claims",
      "reports later edits",
      "old tests run against the change",
      "fail on the old code unless `require_red` is false",
      "removes only new tests attributable to the listed leaves",
      "Without `apply`",
      "starts no process",
      "A change order (`change`)",
      "exactly one node id and `suspects`",
      ".ia/defects.jsonl",
      "the leaf that owns the guilty stage is the one suspect",
      "`limit`",
      "`max_repairs`",
      "`max_suspects`",
      "`max_usd`",
      "`timeout_ms`",
      "`--progress`",
      "decide_invention_node with an amend",
      "`repair.nodes`",
      "`repair.stopped`",
      "`repair.skipped`",
      "`repair.preview`",
      "`spend`",
      "`limitations`",
    ])
      expect(REPAIR_INVENTION_TEXT.description).toContain(word);
  });

  it("shows the preview, one node with a budget and a change order", () => {
    const [preview, one, change] = REPAIR_INVENTION_TEXT.examples.map(
      (e) => e.input as Record<string, unknown>,
    );
    expect(preview).toEqual({ workspace: "/work/ia-demo" });
    expect(one).toEqual({
      workspace: "/work/ia-demo",
      node_ids: ["1"],
      apply: true,
      max_usd: 2,
    });
    expect(change).toEqual({
      workspace: "/work/ia-demo",
      node_ids: ["1"],
      change: "Report the line of a bad token.",
      suspects: ["1.1", "1.2"],
    });
  });
});
