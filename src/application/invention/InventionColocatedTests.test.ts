import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { KERNEL_EXPECT } from "../../domain/invention/inventionBootTestCommand.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { SubmitInventionBuildInput } from "../../domain/invention/inventionRequests.js";
import { err, ok } from "../../domain/result.js";
import {
  addedTestsOf,
  newColocatedTests,
  reverifySubmission,
  withAddedTests,
  withTestTail,
} from "./InventionColocatedTests.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { submissionFor } from "./InventionReverifySubmission.js";

const WS = "/work/space";
const shape = {
  workspace: WS,
  require_red: false,
  timeout_ms: 1000,
  concurrency: 1,
};
const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 1 });
const ledgerWith = (build: object) =>
  ({
    nodes: {
      "1": {
        node_id: "1",
        build: {
          passed: true,
          files: [file("src/a.ts")],
          test_files: [file("src/a.ts.test.ts")],
          test_command: ["t", "src/a.ts.test.ts"],
          ...build,
        },
        builds: [{ id: 1, passed: true }],
      },
    },
  }) as unknown as InventionLedger;
const probeOf = (tests: string[]) => ({
  listTests: vi.fn(async () => ok(tests)),
});

describe("withTestTail", () => {
  it("replaces a tail that is exactly the old test files", () => {
    expect(
      withTestTail(["t", "-x", "a", "b"], ["a", "b"], ["a", "b", "c"]),
    ).toEqual(["t", "-x", "a", "b", "c"]);
  });
  it("keeps a command that does not end with them in order", () => {
    expect(withTestTail(["t", "b", "a"], ["a", "b"], ["a", "b", "c"])).toEqual([
      "t",
      "b",
      "a",
    ]);
    expect(withTestTail(["t"], [], ["c"])).toEqual(["t"]);
  });
});

describe("withAddedTests", () => {
  const base = {
    workspace: WS,
    node_id: "1",
    files: ["a.ts"],
    test_files: ["a.ts.test.ts"],
    edited_files: [],
    require_red: false,
    timeout_ms: 1,
    test_command: ["t", "a.ts.test.ts"],
  } as never;
  it("adds the file and rewrites a per-file command tail", () => {
    expect(withAddedTests(base, ["a.test.ts"])).toMatchObject({
      test_files: ["a.ts.test.ts", "a.test.ts"],
      test_command: ["t", "a.ts.test.ts", "a.test.ts"],
    });
  });
  it("keeps a custom command and only records the file", () => {
    const custom = {
      ...(base as object),
      test_command: ["npm", "test"],
    } as never;
    expect(withAddedTests(custom, ["a.test.ts"])).toMatchObject({
      test_files: ["a.ts.test.ts", "a.test.ts"],
      test_command: ["npm", "test"],
    });
  });
  it("changes nothing when nothing was added", () => {
    expect(withAddedTests(base, [])).toBe(base);
    expect(withAddedTests(base, [], { command: ["t"] })).toBe(base);
  });
  it("gives a runner's per-file command the same tail with the runner", () => {
    const next = withAddedTests(base, ["a.test.ts"], { command: ["t"] });
    expect(next).toMatchObject({
      test_files: ["a.ts.test.ts", "a.test.ts"],
      test_command: ["t", "a.ts.test.ts", "a.test.ts"],
    });
  });
  it.each([false, true])(
    "extends a test tail with named test data = %s",
    (named) => {
      const test = "a.ts.test.ts";
      const data = "tests/golden/check.mjs";
      const added = "a.test.ts";
      const tail = named ? [test, data] : [test];
      const command = ["t", ...tail];
      const recorded = {
        ...(base as object),
        test_files: [test, data],
        test_command: command,
      } as SubmitInventionBuildInput;
      expect(
        withAddedTests(recorded, [added], { command: ["t"] }),
      ).toMatchObject({
        test_files: [test, data, added],
        test_command: [...command, added],
      });
    },
  );
  it("preserves a corpus command while recording a newly colocated test", () => {
    const data = "corpus/input.src";
    const command = ["t", "--corpus", data];
    const recorded = {
      ...(base as object),
      test_files: [data],
      test_command: command,
    } as SubmitInventionBuildInput;
    expect(withAddedTests(recorded, ["a.test.ts"])).toMatchObject({
      test_files: [data, "a.test.ts"],
      test_command: command,
    });
  });
});

const make = { command: ["make", "test"] };
const CHAIN = ["sh", "-c", "make test tests/test_y.c && make boot TEST=y"];
/** A recorded build of `arch/y.c` and `src/y.c` whose host test discovery found. */
const kernelLeaf = (
  over: Partial<SubmitInventionBuildInput> = {},
): SubmitInventionBuildInput => ({
  workspace: WS,
  node_id: "1",
  files: ["arch/y.c", "src/y.c"],
  test_files: ["tests/test_y.c"],
  edited_files: [],
  require_red: false,
  timeout_ms: 1000,
  test_command: ["make", "test", "tests/test_y.c"],
  ...over,
});

describe("withAddedTests in a kernel workspace", () => {
  it("chains a boot test added to a leaf whose command ran a host test", () => {
    const next = withAddedTests(kernelLeaf(), ["tests/boot_y.c"], make);
    expect(next.test_command).toEqual(CHAIN);
    expect(next.test_files).toEqual([
      "tests/test_y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
  });

  it("chains a host test added to a recorded boot command", () => {
    const booted = kernelLeaf({
      test_files: ["tests/boot_y.c", "tests/boot_y.expect"],
      test_command: ["make", "boot", "TEST=y"],
    });
    const next = withAddedTests(booted, ["tests/test_y.c"], make);
    expect(next.test_command).toEqual(CHAIN);
    expect(next.test_files).toEqual([
      "tests/boot_y.c",
      "tests/boot_y.expect",
      "tests/test_y.c",
    ]);
  });

  it("boots a second boot test in turn and records its expect file once", () => {
    const booted = kernelLeaf({
      test_files: [
        "tests/boot_y.c",
        "tests/boot_y.expect",
        "tests/boot_z.expect",
      ],
      test_command: ["make", "boot", "TEST=y"],
    });
    const next = withAddedTests(booted, ["tests/boot_z.c"], make);
    expect(next.test_command).toEqual([
      "sh",
      "-c",
      "make boot TEST=y && make boot TEST=z",
    ]);
    expect(next.test_files).toEqual([
      "tests/boot_y.c",
      "tests/boot_y.expect",
      "tests/boot_z.expect",
      "tests/boot_z.c",
    ]);
  });

  it("keeps the real kernel's boot last for the leaf of src/kmain.c", () => {
    const kernel = kernelLeaf({
      files: ["src/kmain.c", "src/banner.c"],
      test_files: [KERNEL_EXPECT],
      test_command: ["make", "boot"],
    });
    const next = withAddedTests(kernel, ["tests/test_banner.c"], make);
    expect(next.test_command).toEqual([
      "sh",
      "-c",
      "make test tests/test_banner.c && make boot",
    ]);
    expect(next.test_files).toEqual([KERNEL_EXPECT, "tests/test_banner.c"]);
  });

  it("keeps a command that discovery did not build and records both boot files", () => {
    const custom = kernelLeaf({ test_command: ["make", "check"] });
    const next = withAddedTests(custom, ["tests/boot_y.c"], make);
    expect(next.test_command).toEqual(["make", "check"]);
    expect(next.test_files).toEqual([
      "tests/test_y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
  });

  it("does not narrow a whole-suite command that equals the bare runner", () => {
    const whole = kernelLeaf({
      test_files: [],
      test_command: ["make", "test"],
    });
    const next = withAddedTests(whole, ["tests/test_y.c"], make);
    expect(next.test_command).toEqual(["make", "test"]);
    expect(next.test_files).toEqual(["tests/test_y.c"]);
  });

  it("rebuilds a command whose tests were recorded in plan order, not sorted", () => {
    // Dispatch records the planned tests first; discovery built the command over the sorted tests.
    const planned = kernelLeaf({
      files: ["arch/y.c", "src/y.c", "src/b.c"],
      test_files: ["tests/test_y.c", "tests/test_b.c"],
      test_command: ["make", "test", "tests/test_b.c", "tests/test_y.c"],
    });
    const next = withAddedTests(planned, ["tests/boot_y.c"], make);
    expect(next.test_command).toEqual([
      "sh",
      "-c",
      "make test tests/test_b.c tests/test_y.c && make boot TEST=y",
    ]);
    expect(next.test_files).toEqual([
      "tests/test_y.c",
      "tests/test_b.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
  });

  it("never puts the expect file in the command, also without the runner", () => {
    const frame = "tests/boot_y.shot.frame";
    const leaf = kernelLeaf({ test_files: ["tests/test_y.c", frame] });
    const next = withAddedTests(leaf, ["tests/boot_y.c"]);
    expect(next.test_command).toEqual([
      "make",
      "test",
      "tests/test_y.c",
      "tests/boot_y.c",
    ]);
    expect(next.test_files).toContain(frame);
    expect(next.test_files).toContain("tests/boot_y.expect");
  });
});

describe("newColocatedTests", () => {
  it("finds a colocated test the leaf does not list, via one listTests call", async () => {
    const probe = probeOf([
      "src/a.test.ts",
      "src/a.ts.test.ts",
      "src/b.test.ts",
    ]);
    const found = await newColocatedTests(probe, WS, ledgerWith({}));
    expect([...found]).toEqual([["1", ["src/a.test.ts"]]]);
    expect(probe.listTests).toHaveBeenCalledTimes(1);
  });
  it("finds nothing when every colocated test is listed or none exists", async () => {
    const listed = ledgerWith({ test_files: [file("src/a.test.ts")] });
    expect(
      (await newColocatedTests(probeOf(["src/a.test.ts"]), WS, listed)).size,
    ).toBe(0);
    expect(
      (await newColocatedTests(probeOf(["src/c.test.ts"]), WS, ledgerWith({})))
        .size,
    ).toBe(0);
    expect((await newColocatedTests({}, WS, ledgerWith({}))).size).toBe(0);
  });
  it("feeds the resubmission of a recorded build", async () => {
    const ledger = ledgerWith({});
    const found = await newColocatedTests(
      probeOf(["src/a.test.ts"]),
      WS,
      ledger,
    );
    expect(
      withAddedTests(submissionFor(ledger, "1", shape), found.get("1") ?? []),
    ).toMatchObject({ test_files: ["src/a.ts.test.ts", "src/a.test.ts"] });
  });
});

describe("reverifySubmission", () => {
  it("adds the leaf's own new colocated tests from one listing", async () => {
    const probe = probeOf(["src/a.test.ts", "src/b.test.ts"]);
    const context = { probe } as unknown as InventionServiceContext;
    const submitted = await reverifySubmission(
      context,
      ledgerWith({}),
      "1",
      shape,
    );
    expect(submitted).toMatchObject({
      test_files: ["src/a.ts.test.ts", "src/a.test.ts"],
    });
    expect(probe.listTests).toHaveBeenCalledTimes(1);
  });
  it("leaves a node without a passing build as submissionFor makes it", async () => {
    const context = {
      probe: probeOf(["src/a.test.ts"]),
    } as unknown as InventionServiceContext;
    const ledger = ledgerWith({});
    expect(await reverifySubmission(context, ledger, "9", shape)).toEqual(
      submissionFor(ledger, "9", shape),
    );
    expect(addedTestsOf(undefined, ["src/a.test.ts"])).toEqual([]);
  });
});

describe("reverifySubmission with the workspace runner", () => {
  const built = ledgerWith({
    files: [file("arch/y.c"), file("src/y.c")],
    test_files: [file("tests/test_y.c")],
    test_command: ["make", "test", "tests/test_y.c"],
  });
  const contextOf = (tests: string[], readConfig: () => Promise<unknown>) =>
    ({
      probe: probeOf(tests),
      store: { readConfig },
    }) as unknown as InventionServiceContext;

  it("reads the runner for a leaf that gained a boot test and chains it", async () => {
    const readConfig = vi.fn(async () => ok({ test_runner: make }));
    const listed = ["tests/test_y.c", "tests/boot_y.c"];
    const context = contextOf(listed, readConfig);
    const submitted = await reverifySubmission(context, built, "1", shape);
    expect(submitted.test_command).toEqual(CHAIN);
    expect(submitted.test_files).toEqual([
      "tests/test_y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
    expect(readConfig).toHaveBeenCalledTimes(1);
    expect(readConfig).toHaveBeenCalledWith(WS, "reverify_invention");
  });

  it("does not read the config for a leaf without a new test", async () => {
    const readConfig = vi.fn(async () => ok({ test_runner: make }));
    const context = contextOf(["tests/test_y.c"], readConfig);
    expect(await reverifySubmission(context, built, "1", shape)).toEqual(
      submissionFor(built, "1", shape),
    );
    expect(readConfig).not.toHaveBeenCalled();
  });

  it("keeps the tail rule when the config cannot be read or names no runner", async () => {
    const failing = async () => err(new AnalysisInputError("op"));
    const empty = async () => ok({});
    const ledger = ledgerWith({});
    for (const readConfig of [failing, empty]) {
      const context = contextOf(["src/a.test.ts"], readConfig);
      const submitted = await reverifySubmission(context, ledger, "1", shape);
      expect(submitted).toMatchObject({
        test_files: ["src/a.ts.test.ts", "src/a.test.ts"],
        test_command: ["t", "src/a.ts.test.ts", "src/a.test.ts"],
      });
    }
  });
});
