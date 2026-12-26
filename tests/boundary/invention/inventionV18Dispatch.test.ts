import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildable,
  cli,
  decide,
  splitRoot,
  startNode,
} from "../../fixtures/inventionV18Cli.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** A fake claude builder: node 1.2 imports lib/x.mjs, which node 1.1 owns, while 1.2 depends on nothing. */
const FAKE_BUILDER = `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const prompt = process.argv[process.argv.indexOf("-p") + 1];
const id = /^# Node ([\\d.]+):/mu.exec(prompt)?.[1];
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const test = (path, from) => put(path, 'import { test } from "node:test";\\nimport "' + from + '";\\ntest("loads", () => {});\\n');
if (id === "1.1") {
  put("lib/x.mjs", "export const x = 1;\\n");
  test("lib/x.test.mjs", "./x.mjs");
} else {
  put("bin/run.mjs", 'import { x } from "../lib/x.mjs";\\nexport const run = () => x;\\n');
  test("bin/run.test.mjs", "./run.mjs");
}
process.stdout.write(JSON.stringify({ result: "built " + id, total_cost_usd: 0.1, duration_ms: 1, usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } }));
`;

const faultedDispatch = async () => {
  const workspace = await startNode("rea-invention-v18-dispatch-");
  const bin = await createTestTempDirectory("rea-invention-v18-bin-");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "claude"), FAKE_BUILDER);
  await chmod(join(bin, "claude"), 0o755);
  await cli("configure-invention", {
    workspace,
    builder: { preset: "claude" },
    apply: true,
  });
  await splitRoot(workspace);
  await decide(workspace, "1.1", buildable(["lib/x.mjs", "lib/x.test.mjs"]));
  await decide(
    workspace,
    "1.2",
    buildable(["bin/run.mjs", "bin/run.test.mjs"]),
  );
  return cli(
    "dispatch-invention",
    { workspace, node_ids: ["1.2"], apply: true },
    { PATH: `${bin}:${process.env.PATH}` },
  );
};

describe("dispatch_invention through the CLI (P7)", () => {
  it("flags a decision fault and tells the caller to reopen and decide again", async () => {
    const json = await faultedDispatch();
    const row = (json.dispatched as Array<Record<string, any>>).find(
      (entry) => entry.node_id === "1.2",
    );
    expect(row?.passed).toBe(false);
    expect(row?.decision_fault).toBe(true);
    expect(json.next.action).toBe("decide");
    expect(json.next.node_id).toBe("1.2");
    expect(json.next.guidance).toContain("Reopen");
    expect(json.next.guidance).toContain(row?.reason);
  }, 300_000);
});
