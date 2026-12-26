import { describe, expect, it, vi } from "vitest";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import { ok } from "../../domain/result.js";
import {
  WS,
  digest,
  hardenSetup,
  ran,
  refused,
} from "./InventionHardenLeaf.fixture.js";
import { cleanUpLeaf } from "./InventionHardenLeafCleanup.js";
import { judgeStrengthening } from "./InventionHardenLeafAttempt.js";
import {
  rewriteBuild,
  startedRun,
  withPorts,
  write,
} from "./InventionHardenLeafJob.fixture.js";

const STRONGER = "stronger\n";

/** The fake workspace and a run prepared with the submit. */
const setup = async (submit: typeof submitBuildInWorkspace) => {
  const fake = await hardenSetup();
  const run = await startedRun(fake.context, submit);
  const build = () => fake.ledgers.get(WS)?.nodes["1.1"]?.build;
  return { ...fake, run, build };
};

type Fake = Awaited<ReturnType<typeof setup>>;

/**
 * Leave the workspace as a submit does that commits the strengthened test file and then answers
 * with an error: the file is changed, and the ledger records another passing build with its digest.
 */
const commitStronger = ({ files, ledgers, build }: Fake): void => {
  write(files, { "a.test.ts": STRONGER });
  rewriteBuild(ledgers, {
    build_id: (build()?.build_id ?? 0) + 1,
    test_files: [{ path: "a.test.ts", sha256: digest(STRONGER), loc: 5 }],
  });
};

describe("cleanUpLeaf and the ledger", () => {
  it("refuses a retry over a worker's edits made during the trial", async () => {
    const fake = await setup(vi.fn(submitBuildInWorkspace));
    fake.files.set("a.test.ts", "builder test");
    const context = withPorts(fake.context, {
      probe: {
        runTest: async () => {
          write(fake.files, { "a.ts": "worker", "a.spec.ts": "worker test" });
          return ok(ran(1, "trial failed"));
        },
      },
    });
    const run = { ...fake.run, context };
    const trial = await judgeStrengthening(run, ok(ran(0)));
    expect(trial.failed).toContain("trial failed");
    const retry = await run.writeBrief(WS, "1.1", "retry", "harden_invention");
    expect(retry.ok).toBe(false);
    expect(await cleanUpLeaf(run)).toEqual({
      restored: ["a.test.ts"],
      removed: [],
      problems: ["IA left later edits in place: a.spec.ts, a.ts"],
    });
    expect(fake.files.get("a.ts")).toBe("worker");
    expect(fake.files.get("a.spec.ts")).toBe("worker test");
    expect(fake.files.get("a.test.ts")).toBe("test a\n");
  });

  it("submits the build the leaf had when an attempt's submit recorded another passing one", async () => {
    const submit = vi.fn(submitBuildInWorkspace);
    const fake = await setup(submit);
    commitStronger(fake);
    expect(fake.build()?.passed).toBe(true);
    expect(await cleanUpLeaf(fake.run)).toEqual({
      restored: ["a.test.ts"],
      removed: [],
      problems: [],
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]?.[1]).toMatchObject({
      node_id: "1.1",
      files: ["a.ts"],
      test_files: ["a.test.ts"],
    });
    // The ledger records the test file as it was put back, not the strengthened one.
    expect(fake.build()?.passed).toBe(true);
    expect(fake.build()?.test_files[0]?.sha256).toBe(digest("test a\n"));
  });

  it("says that the ledger still records an attempt's build when the old one is refused", async () => {
    const submit = vi.fn(async () => refused("The disk is full."));
    const fake = await setup(submit);
    commitStronger(fake);
    expect(await cleanUpLeaf(fake.run)).toEqual({
      restored: ["a.test.ts"],
      removed: [],
      problems: [
        "The ledger still records the build of an attempt on node 1.1, whose test files IA put back as they were. Build refused: The disk is full.",
      ],
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(fake.build()?.test_files[0]?.sha256).toBe(digest(STRONGER));
  });

  it("says that created files may remain when the workspace can no longer be listed", async () => {
    const submit = vi.fn(submitBuildInWorkspace);
    const { run, files, context } = await setup(submit);
    write(files, { "notes.md": "n\n", "a.test.ts": "changed\n" });
    const blind = withPorts(context, {
      probe: { listFiles: async () => refused("git is missing") },
    });
    expect(await cleanUpLeaf({ ...run, context: blind })).toEqual({
      restored: ["a.test.ts"],
      removed: [],
      problems: [
        "IA could not list the workspace's files, so files a builder created may remain.",
      ],
    });
    expect(files.has("notes.md")).toBe(true);
    expect(submit).not.toHaveBeenCalled();
  });
});
