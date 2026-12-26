import { chmod, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { put, runArgs } from "../../fixtures/inventionV18Cli.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const USAGE =
  "usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 }";

/**
 * A fake claude. The first plan for the root leaf plans `src/a.mjs`; later plans plan `src/b.mjs`.
 * A builder of `a` writes its planned files, then waits for an unrelated workspace write.
 * A builder of `b` writes a passing pair.
 */
const FAKE = `#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const prompt = process.argv[process.argv.indexOf("-p") + 1];
const bin = ${JSON.stringify("__BIN__")};
const counter = join(bin, "plans");
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const done = (extra) => process.stdout.write(JSON.stringify({ result: "", total_cost_usd: 0.1, duration_ms: 1, ${USAGE}, ...extra }));
if (process.argv.includes("--json-schema")) {
  const seen = existsSync(counter) ? readFileSync(counter, "utf8").length : 0;
  appendFileSync(counter, "x");
  const stem = seen === 0 ? "a" : "b";
  const knowledge = { what_it_is: "word counter", what_it_does: "counts", how_it_works: "fake", sources: [{ basis: "derived", reference: "fake" }] };
  const decision = { kind: "buildable", interface: "export name", approach: "write a constant", test_plan: "node:test beside the file", estimated_loc: 10, files: ["src/" + stem + ".mjs", "src/" + stem + ".test.mjs"], depends_on: [] };
  done({ structured_output: { knowledge, decision } });
} else {
  const planned = /Planned files: ([^\\n]+)/u.exec(prompt)?.[1]?.split(/,\\s*/u)[0];
  const stem = planned.split("/").pop().replace(/\\.mjs$/u, "");
  put(planned, "export const name = " + JSON.stringify(stem) + ";\\n");
  const check = stem === "a" ? "assert.equal(1, 2)" : "assert.equal(name, " + JSON.stringify(stem) + ")";
  put("src/" + stem + ".test.mjs", 'import { test } from "node:test";\\nimport assert from "node:assert/strict";\\nimport { name } from "./' + stem + '.mjs";\\ntest("name", () => ' + check + ");\\n");
  if (stem === "a") {
    put(join(bin, "builder-ready"), "");
    const deadline = Date.now() + 30_000;
    while (!existsSync(join(bin, "concurrent-write-done"))) {
      if (Date.now() >= deadline) throw new Error("Concurrent write did not finish");
      await delay(20);
    }
  }
  done({});
}
`;

describe("invent sweeps a superseded attempt (P1)", () => {
  it("removes superseded planned files and preserves an unrelated concurrent write", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v18-sweep-");
    const bin = await createTestTempDirectory("rea-invention-v18-sweepbin-");
    await writeFile(join(bin, "claude"), FAKE.replace("__BIN__", bin));
    await chmod(join(bin, "claude"), 0o755);
    const existing = "export const keep = 1;\n";
    const concurrent = "export const concurrent = 2;\n";
    await put(workspace, "src/keep.mjs", existing);
    const running = runArgs(
      [
        "invent",
        "wc",
        "--goal",
        "count words",
        "--workspace",
        workspace,
        "--runner",
        "node",
      ],
      { PATH: `${bin}:${process.env.PATH}` },
    );
    const writeConcurrently = async () => {
      try {
        await expect
          .poll(() => existsSync(join(bin, "builder-ready")), {
            timeout: 30_000,
          })
          .toBe(true);
        await put(workspace, "src/concurrent.mjs", concurrent);
      } finally {
        await writeFile(join(bin, "concurrent-write-done"), "");
      }
    };
    const [{ exitCode, json }] = await Promise.all([
      running,
      writeConcurrently(),
    ]);
    expect(exitCode, JSON.stringify(json)).toBe(0);
    expect(json.removed).toEqual(["src/a.mjs", "src/a.test.mjs"]);
    expect(json.dispatched).toContainEqual(
      expect.objectContaining({ unattributed: ["src/concurrent.mjs"] }),
    );
    expect(existsSync(join(workspace, "src/a.mjs"))).toBe(false);
    expect(existsSync(join(workspace, "src/a.test.mjs"))).toBe(false);
    expect(await readFile(join(workspace, "src/concurrent.mjs"), "utf8")).toBe(
      concurrent,
    );
    expect(await readFile(join(workspace, "src/keep.mjs"), "utf8")).toBe(
      existing,
    );
    expect(existsSync(join(workspace, "src/b.mjs"))).toBe(true);
    expect(existsSync(join(workspace, "src/b.test.mjs"))).toBe(true);
  }, 300_000);
});
