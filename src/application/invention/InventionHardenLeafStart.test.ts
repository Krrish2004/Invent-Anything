import { describe, expect, it, vi } from "vitest";
import { hardenBrief } from "../../domain/invention/inventionHardenBrief.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import {
  INITIAL,
  TEST_COMMAND,
  WS,
  digest,
  hardenSetup,
  refused,
} from "./InventionHardenLeaf.fixture.js";
import { strengthenLeaf } from "./InventionHardenLeaf.js";
import {
  BRIEF,
  job,
  rewriteBuild,
  startedRun,
} from "./InventionHardenLeafJob.fixture.js";
import { prepareStrengthening } from "./InventionHardenLeafStart.js";
import { changeInWorkspace } from "./InventionLedgerCommits.js";

type Fake = Awaited<ReturnType<typeof hardenSetup>>;

const PORTS = { submit: submitBuildInWorkspace, signal: undefined };
const STALE = { usd: 9, runs: 1, input_tokens: 1, output_tokens: 1 };
const NO_SNAPSHOT =
  "This IA cannot snapshot files, so it cannot put a leaf back after a builder changed it.";
const NO_PASSING_BUILD =
  "has no passing build, so it has no tests to strengthen.";

const prepare = (fake: Fake, change: Parameters<typeof job>[0] = {}) =>
  prepareStrengthening(fake.context, job(change), PORTS);

const started = (fake: Fake) => startedRun(fake.context);

const measured = (path: string) => ({
  path,
  sha256: digest(INITIAL[path] ?? ""),
  loc: 5,
});

/** The brief for leaf 1.1 with the given test files and its recorded command. */
const briefFor = (testFiles: string[]) =>
  hardenBrief(BRIEF, {
    files: ["a.ts"],
    testFiles,
    testCommand: TEST_COMMAND,
  });

describe("prepareStrengthening", () => {
  it("gives the run of a leaf with a passing build", async () => {
    const fake = await hardenSetup();
    fake.script.costs.push(STALE);
    const run = await started(fake);
    expect(run.sources).toEqual(["a.ts"]);
    expect(run.before).toEqual(["a.test.ts", "a.ts"]);
    expect(run.original).toBe(fake.ledgers.get(WS));
    expect(run.text).toBe(briefFor(["a.test.ts"]));
    // The sources, the tests and each source's colocated test path, every path once.
    expect(fake.snapshots).toEqual([["a.ts", "a.test.ts"]]);
    // The cost file an earlier run left behind was taken away.
    expect(fake.script.costs).toEqual([]);
    expect([fake.builderRuns, fake.briefs]).toEqual([[], []]);
  });

  it("counts a test file recorded among the build's files as a test", async () => {
    const fake = await hardenSetup();
    rewriteBuild(fake.ledgers, {
      files: [measured("a.ts"), measured("a.test.ts")],
      test_files: [],
    });
    const run = await started(fake);
    expect(run.sources).toEqual(["a.ts"]);
    expect(run.text).toBe(briefFor(["a.test.ts"]));
  });

  it("counts a boot expect file recorded among the build's files as a test", async () => {
    const fake = await hardenSetup();
    // A build submitted by hand can record the expect file of a boot test among its files.
    rewriteBuild(fake.ledgers, {
      files: [measured("a.ts"), measured("tests/boot_gdt.expect")],
    });
    const run = await started(fake);
    expect(run.sources).toEqual(["a.ts"]);
    expect(run.text).toBe(briefFor(["a.test.ts", "tests/boot_gdt.expect"]));
    expect(fake.snapshots).toEqual([
      ["a.ts", "a.test.ts", "tests/boot_gdt.expect"],
    ]);
  });

  it("snapshots the colocated test path of a leaf that records no test file", async () => {
    const fake = await hardenSetup();
    rewriteBuild(fake.ledgers, { test_files: [] });
    const run = await started(fake);
    expect(fake.snapshots).toEqual([["a.ts", "a.test.ts"]]);
    expect(run.text).toBe(briefFor([]));
  });

  it("refuses a leaf with no test file when the brief names no file for new tests", async () => {
    const fake = await hardenSetup();
    rewriteBuild(fake.ledgers, { test_files: [] });
    const brief = BRIEF.replace(/^Write the new tests in .*$/mu, "");
    expect(brief).not.toBe(BRIEF);
    expect(await prepare(fake, { brief })).toBe(
      "Node 1.1 records no test file and its sources have no test path convention, so a builder has no file to write tests in; add a test by hand.",
    );
    expect(fake.snapshots).toEqual([]);
  });

  it("refuses a leaf whose build the ledger would not take", async () => {
    const fake = await hardenSetup();
    const scope = { operation: "test_operation", workspace: WS };
    const reopened = await changeInWorkspace(fake.context, scope, {
      kind: "decide",
      node_id: "1.2",
      decision: { kind: "reopen" },
    });
    expect(reopened.ok).toBe(true);
    expect(await prepare(fake)).toBe(
      "1 node(s) still need knowledge, a decision or resolution; finish decomposing before building.",
    );
    expect(fake.snapshots).toEqual([]);
  });

  it("refuses a node that is missing, unbuilt or whose build failed", async () => {
    const fake = await hardenSetup();
    expect(await prepare(fake, { node_id: "1.2.1" })).toBe(
      "Node 1.2.1 does not exist.",
    );
    expect(await prepare(fake, { node_id: "1.2" })).toBe(
      `Node 1.2 ${NO_PASSING_BUILD}`,
    );
    expect(await prepare(fake, { workspace: "/no/invention" })).toBe(
      "This workspace has no invention yet. Call start_invention first.",
    );
    rewriteBuild(fake.ledgers, { passed: false });
    expect(await prepare(fake)).toBe(`Node 1.1 ${NO_PASSING_BUILD}`);
    expect(fake.snapshots).toEqual([]);
  });

  it("refuses when IA cannot snapshot files or write a brief", async () => {
    const blind = await hardenSetup({ probe: { snapshotFiles: undefined } });
    expect(await prepare(blind)).toBe(NO_SNAPSHOT);
    const mute = await hardenSetup({ store: { writeBrief: undefined } });
    expect(await prepare(mute)).toBe("This IA cannot write a builder brief.");
    expect(mute.snapshots).toEqual([]);
    const big = 'File "a.ts" is larger than 4 MiB.';
    const heavy = await hardenSetup({
      probe: { snapshotFiles: async () => refused(big) },
    });
    expect(await prepare(heavy)).toBe(big);
  });

  it("leaves the file list undefined when the workspace cannot be listed", async () => {
    const without = await hardenSetup({ probe: { listFiles: undefined } });
    expect((await started(without)).before).toBeUndefined();
    const failing = await hardenSetup({
      probe: { listFiles: async () => refused("git is missing") },
    });
    expect((await started(failing)).before).toBeUndefined();
  });
});

describe("strengthenLeaf before the builder runs", () => {
  it("returns the reason without running the builder when the probe cannot snapshot", async () => {
    const fake = await hardenSetup({ probe: { snapshotFiles: undefined } });
    const submit = vi.fn(submitBuildInWorkspace);
    const leaf = await strengthenLeaf(fake.context, job(), undefined, {
      submit,
    });
    expect(leaf).toEqual({
      node_id: "1.1",
      attempts: 0,
      strengthened: false,
      reason: NO_SNAPSHOT,
    });
    expect([fake.builderRuns, fake.briefs]).toEqual([[], []]);
    expect(submit).not.toHaveBeenCalled();
  });
});
