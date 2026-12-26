import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { inventInputSchema } from "../../../src/domain/invention/inventionInventRequests.js";
import {
  installFakeClaude,
  withEnv,
  withPath,
  type FakeClaudeOptions,
} from "../../fixtures/inventionV9FakeClaude.js";
import { must, service } from "../../fixtures/inventionHarness.js";
import { readLedger } from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const isPlanner = (argv: string[]) => argv.includes("--json-schema");

const argvOf = async (file: string): Promise<string[][]> => {
  if (!existsSync(file)) return [];
  return (await readFile(file, "utf8"))
    .trim()
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as string[]);
};

const promptOf = (argv: string[]) => argv[argv.indexOf("-p") + 1] ?? "";

const inClaude = <T>(bin: string, task: () => Promise<T>) =>
  withEnv("ANTHROPIC_API_KEY", undefined, () => withPath(bin, task));

const configured = async (options: FakeClaudeOptions) => {
  const workspace = await createTestTempDirectory("rea-invention-v17-");
  const bin = await createTestTempDirectory("rea-invention-v17-bin-");
  const argvFile = join(bin, "argv.jsonl");
  await installFakeClaude(bin, argvFile, options);
  must(await service.start({ workspace, name: "wc", goal: "count words" }));
  must(
    (await service.configure({
      workspace,
      test_runner: { command: [process.execPath, "--test"] },
      planner: { preset: "claude" },
      builder: { preset: "claude" },
      apply: true,
    })) as never,
  );
  return { workspace, bin, argvFile };
};

const planApplied = (workspace: string, bin: string) =>
  inClaude(bin, async () =>
    must(await service.plan({ workspace, apply: true })),
  );

const plannerPrompts = async (argvFile: string) =>
  (await argvOf(argvFile)).filter(isPlanner).map(promptOf);

describe("a leaf that only plans tests (P4)", () => {
  it("refuses the first answer and accepts the retry", async () => {
    const { workspace, bin, argvFile } = await configured({
      testOnlyFirstFor: "Count words",
    });
    const planned = await planApplied(workspace, bin);
    const entry = (planned.planned ?? []).find((e) => e.node_id === "1.1");
    expect(entry?.attempts).toBe(2);
    expect(entry?.decided).not.toBeNull();
    const retry = (await plannerPrompts(argvFile)).find((p) =>
      p.includes("Attempt 1 refused"),
    );
    expect(retry).toContain("Every planned file of this leaf is a test");
    const ledger = await readLedger(workspace);
    expect(ledger.nodes["1.1"].decision.files).toEqual(["src/count-words.mjs"]);
  }, 300_000);
});

describe("a leaf that names another leaf's file (P5)", () => {
  // v18 P6 narrowed the v17 refusal: naming the file of a node the leaf depends on is an import and
  // is accepted; a file of a node outside its upstream is refused (tests/boundary/invention/inventionV18Decide.test.ts).
  it("accepts on the first attempt a leaf naming the file of the node it depends on", async () => {
    const { workspace, bin, argvFile } = await configured({
      namesFileOfFirstFor: ["Format output", "Count words"],
    });
    const planned = await planApplied(workspace, bin);
    const entry = (planned.planned ?? []).find((e) => e.node_id === "1.2");
    expect(entry?.attempts).toBe(1);
    expect(entry?.decided).not.toBeNull();
    const retry = (await plannerPrompts(argvFile)).find((p) =>
      p.includes("Attempt 1 refused"),
    );
    expect(retry).toBeUndefined();
    const ledger = await readLedger(workspace);
    expect(ledger.nodes["1.2"].decision.depends_on).toEqual(["1.1"]);
    expect(ledger.nodes["1.2"].decision.interface).toContain(
      "src/count-words.mjs",
    );
  }, 300_000);

  it("still loads a stored ledger that holds such a decision", async () => {
    const { workspace, bin } = await configured({});
    await planApplied(workspace, bin);
    const ledger = await readLedger(workspace);
    ledger.nodes["1.2"].decision.interface =
      "export name, built on src/count-words.mjs";
    await writeFile(
      join(workspace, ".ia", "invention.json"),
      JSON.stringify(ledger, null, 2),
    );
    must(await service.inspect({ workspace }));
    must(await service.verify({ workspace }));
  }, 300_000);
});

describe("invent rounds default (P6)", () => {
  it("accepts more than 6 rounds by default", () => {
    const parsed = inventInputSchema.parse({
      workspace: "/tmp/x",
      name: "wc",
      goal: "count words",
    });
    expect(parsed.rounds).toBe(20);
    expect(parsed.rounds).toBeGreaterThan(6);
  });
});

describe("the end-to-end gap (P2)", () => {
  it("reports a dependent pair with no integration tests", async () => {
    const { workspace, bin } = await configured({});
    const planned = await planApplied(workspace, bin);
    expect(
      (planned.limitations ?? []).some((line) =>
        line.includes("nothing tests the two together"),
      ),
    ).toBe(true);
  }, 300_000);

  it("stays quiet once the root split sets integration tests", async () => {
    const { workspace, bin } = await configured({});
    await planApplied(workspace, bin);
    must(
      await service.decide({
        workspace,
        node_id: "1",
        decision: { kind: "integration", integration: "tests" },
      }),
    );
    const again = await inClaude(bin, async () =>
      must(await service.plan({ workspace, apply: true })),
    );
    expect(
      (again.limitations ?? []).some((line) =>
        line.includes("nothing tests the two together"),
      ),
    ).toBe(false);
  }, 300_000);
});

describe("the planner brief (P1)", () => {
  it("carries the machine invention-diff command", async () => {
    const { workspace, bin } = await configured({});
    await planApplied(workspace, bin);
    const dir = join(workspace, ".ia", "briefs");
    const files = (await readdir(dir)).filter((f) => f.endsWith(".md"));
    expect(files.length).toBeGreaterThan(0);
    const briefs = await Promise.all(
      files.map((f) => readFile(join(dir, f), "utf8")),
    );
    const brief = briefs.find((text) => text.includes("invention-diff"));
    expect(brief).toBeDefined();
    expect(brief).toContain("scripts/ia.mjs");
  }, 300_000);
});
