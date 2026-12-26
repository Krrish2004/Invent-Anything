import { describe, expect, it } from "vitest";

import {
  buildable,
  cli,
  decide,
  run,
  splitRoot,
  startNode,
} from "../../fixtures/inventionV18Cli.js";

/** A split root whose first leaf plans `lib/x.mjs`; the second leaf is still open. */
const withLib = async () => {
  const workspace = await startNode("rea-invention-v18-decide-");
  await splitRoot(workspace);
  await decide(workspace, "1.1", buildable(["lib/x.mjs", "lib/x.test.mjs"]));
  return workspace;
};

const runner = (extra: Record<string, unknown>) =>
  buildable(["bin/run.mjs", "bin/run.test.mjs"], {
    approach: "a command line wrapper that imports ../lib/x.mjs and calls it",
    ...extra,
  });

const decideRaw = (workspace: string, decision: object) =>
  run("decide-invention-node", { workspace, node_id: "1.2", decision });

describe("decide_invention_node through the CLI (P6)", () => {
  it("refuses a named file of a non-upstream node, resolved from ../", async () => {
    const workspace = await withLib();
    const { exitCode, json } = await decideRaw(workspace, runner({}));
    expect(exitCode).not.toBe(0);
    const issue = json.details.issues[0];
    expect(issue.observed.rule).toBe("undeclared_dependency");
    const text = JSON.stringify(json);
    expect(text).toContain("lib/x.mjs, which node 1.1 owns; add 1.1");
    expect(text).toContain("depends_on");
  }, 120_000);

  it("accepts the same decision once the node is in depends_on", async () => {
    const workspace = await withLib();
    const json = await cli("decide-invention-node", {
      workspace,
      node_id: "1.2",
      decision: runner({ depends_on: ["1.1"] }),
    });
    expect(json.progress.needs_decision).toBe(0);
  }, 120_000);

  it("accepts naming an upstream file in the interface", async () => {
    const workspace = await withLib();
    const json = await cli("decide-invention-node", {
      workspace,
      node_id: "1.2",
      decision: buildable(["bin/run.mjs", "bin/run.test.mjs"], {
        interface: "export run, built on lib/x.mjs",
        depends_on: ["1.1"],
      }),
    });
    expect(json.progress.needs_decision).toBe(0);
  }, 120_000);

  it("refuses the interface naming that file when 1.1 is not upstream", async () => {
    const workspace = await withLib();
    const { json } = await decideRaw(
      workspace,
      buildable(["bin/run.mjs", "bin/run.test.mjs"], {
        interface: "export run, built on lib/x.mjs",
      }),
    );
    expect(json.details.issues[0].observed.rule).toBe("undeclared_dependency");
  }, 120_000);
});
