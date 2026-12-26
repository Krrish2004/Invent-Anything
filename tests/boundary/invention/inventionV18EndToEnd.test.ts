import { describe, expect, it } from "vitest";

import {
  buildable,
  cli,
  decide,
  splitRoot,
  startNode,
} from "../../fixtures/inventionV18Cli.js";

const GAP = "nothing tests the two together";

/** A decided tree whose second leaf depends on the first and plans `second_files`. */
const planLimitations = async (
  second_files: string[],
  extra: Record<string, unknown> = {},
) => {
  const workspace = await startNode("rea-invention-v18-e2e-");
  await cli("configure-invention", {
    workspace,
    planner: { preset: "claude" },
    apply: true,
  });
  await splitRoot(workspace);
  await decide(
    workspace,
    "1.1",
    buildable(["src/pool.c", "tests/test_pool.c"]),
  );
  await decide(
    workspace,
    "1.2",
    buildable(second_files, { depends_on: ["1.1"], ...extra }),
  );
  const json = await cli("plan-invention", { workspace, apply: true });
  return (json.limitations ?? []) as string[];
};

describe("the end-to-end gap through plan_invention (P8)", () => {
  it("reports one gap when the dependent leaf has only unit tests", async () => {
    const lines = await planLimitations(["src/ring.c", "tests/test_ring.c"]);
    expect(lines.filter((line) => line.includes(GAP))).toHaveLength(1);
    expect(lines.join("\n")).toContain('Split 1 ("wc")');
  }, 120_000);

  it("reports no gap when the dependent leaf plans tests/test_e2e.c", async () => {
    const lines = await planLimitations([
      "src/ring.c",
      "tests/test_ring.c",
      "tests/test_e2e.c",
    ]);
    expect(lines.join("\n")).not.toContain(GAP);
  }, 120_000);

  it("reports no gap when the dependent leaf's test command runs invention-diff", async () => {
    const lines = await planLimitations(["src/ring.c", "tests/test_ring.c"], {
      test_command: [
        "rea",
        "invention-diff",
        "--subject",
        JSON.stringify(["./build/ring"]),
        "--oracle",
        JSON.stringify(["./reference/ring"]),
        "--corpus",
        "tests/corpus/*.txt",
      ],
    });
    expect(lines.join("\n")).not.toContain(GAP);
  }, 120_000);
});
