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

/** A fake claude builder that writes the two leaves' files and their own tests. */
const FAKE_BUILDER = `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const prompt = process.argv[process.argv.indexOf("-p") + 1];
const id = /^# Node ([\\d.]+):/mu.exec(prompt)?.[1];
const stem = id === "1.1" ? "alpha" : "beta";
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
put("lib/" + stem + ".mjs", "export const " + stem + " = 1;\\n");
put("lib/" + stem + ".test.mjs", 'import { test } from "node:test";\\nimport { ' + stem + ' } from "./' + stem + '.mjs";\\ntest("value", () => { if (' + stem + ' !== 1) throw new Error("x"); });\\n');
if (id === "1.2") put("test/whole.test.mjs", 'import { test } from "node:test";\\nimport { alpha } from "../lib/alpha.mjs";\\nimport { beta } from "../lib/beta.mjs";\\ntest("whole", () => { if (alpha + beta !== 2) throw new Error("x"); });\\n');
process.stdout.write(JSON.stringify({ result: "built " + id, total_cost_usd: 0.1, duration_ms: 1, usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } }));
`;

describe("dispatch_invention builds glue (v19 P6)", () => {
  it("reaches complete in one call with no manual submit", async () => {
    const workspace = await startNode("rea-invention-v19-glue-");
    const bin = await createTestTempDirectory("rea-invention-v19-bin-");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "claude"), FAKE_BUILDER);
    await chmod(join(bin, "claude"), 0o755);
    await cli("configure-invention", {
      workspace,
      builder: { preset: "claude" },
      apply: true,
    });
    await splitRoot(workspace, {
      integration: "tests",
      test_command: [process.execPath, "--test", "test/whole.test.mjs"],
    });
    await decide(
      workspace,
      "1.1",
      buildable(["lib/alpha.mjs", "lib/alpha.test.mjs"]),
    );
    await decide(
      workspace,
      "1.2",
      buildable(["lib/beta.mjs", "lib/beta.test.mjs"]),
    );
    const json = await cli(
      "dispatch-invention",
      { workspace, apply: true },
      { PATH: `${bin}:${process.env.PATH}` },
    );
    const rows = json.dispatched as Array<Record<string, any>>;
    expect(rows.filter((row) => row.glue === true)).toEqual([
      expect.objectContaining({ node_id: "1", passed: true, glue: true }),
    ]);
    expect(json.phase).toBe("complete");
    expect(json.next.action).toBe("complete");
    // test/whole.test.mjs imports both parts: it is no rerun of the children's own tests.
    const limitations: string[] = json.limitations ?? [];
    const reruns = limitations.filter((line) => line.includes("only reruns"));
    expect(reruns).toEqual([]);
  }, 300_000);
});
