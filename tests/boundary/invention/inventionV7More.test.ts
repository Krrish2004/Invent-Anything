import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { plannedPair } from "../../fixtures/inventionV7Builder.js";
import {
  must,
  put,
  readLedger,
  service,
} from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const builder = (concurrency: number) => ({
  command: ["node", "tools/fake-builder.mjs"],
  concurrency,
  attempts: 2,
  timeout_ms: 60_000,
});

const configure = async (workspace: string, concurrency = 1) =>
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      builder: builder(concurrency),
      apply: true,
    })) as never,
  );

describe("dispatch with a fake builder", () => {
  it("previews both leaves without writing anything", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await plannedPair(workspace, ["Alpha", "Beta"]);
    await configure(workspace);
    const preview = must(await service.dispatch({ workspace, apply: false }));
    expect((preview.dispatched ?? []).map((d) => d.node_id).sort()).toEqual([
      "1.1",
      "1.2",
    ]);
    expect(existsSync(join(workspace, "src"))).toBe(false);
    expect(existsSync(join(workspace, ".ia", "briefs"))).toBe(false);
  });

  it("builds both leaves, writing briefs, and retries a failing first attempt", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await plannedPair(workspace, ["Alpha", "Flaky"]);
    await configure(workspace);
    const done = must(await service.dispatch({ workspace, apply: true }));
    const byId = Object.fromEntries(
      (done.dispatched ?? []).map((d) => [d.node_id, d]),
    );
    expect(byId["1.1"]).toMatchObject({ passed: true, attempts: 1 });
    expect(byId["1.2"]).toMatchObject({ passed: true, attempts: 2 });
    for (const id of ["1.1", "1.2"])
      expect(existsSync(join(workspace, ".ia", "briefs", `${id}.md`))).toBe(
        true,
      );
    expect(done.phase).toBe("complete");
    const ledger = await readLedger(workspace);
    expect(ledger.nodes["1.2"].build.passed).toBe(true);
    expect(ledger.nodes["1.2"].build.test_files[0].path).toBe(
      "src/flaky.test.mjs",
    );
    expect(must(await service.verify({ workspace })).verification?.ok).toBe(
      true,
    );
  });

  it("builds two leaves at once when their tests already exist", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await plannedPair(workspace, ["Alpha", "Beta"]);
    for (const stem of ["alpha", "beta"])
      await put(workspace, `src/${stem}.test.mjs`, `import "./${stem}.mjs";\n`);
    await configure(workspace, 2);
    const done = must(await service.dispatch({ workspace, apply: true }));
    expect(done.dispatched?.map((d) => d.passed)).toEqual([true, true]);
    expect(done.phase).toBe("complete");
  });

  // Concurrent test-first leaves run their red checks in sandbox copies, since
  // red checks stage files under the workspace's .ia/ directory.
  it("builds two test-first leaves at once (concurrency 2)", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await plannedPair(workspace, ["Alpha", "Beta"]);
    await configure(workspace, 2);
    const done = must(await service.dispatch({ workspace, apply: true }));
    expect(done.dispatched?.every((d) => d.passed)).toBe(true);
  });

  it("refuses without a builder configuration", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await plannedPair(workspace, ["Alpha", "Beta"]);
    await put(workspace, ".ia/config.json", "{}");
    expect((await service.dispatch({ workspace, apply: true })).ok).toBe(false);
  });
});
