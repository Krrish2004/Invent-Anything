import { cp, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { AnalysisError } from "../domain/analysisErrorBase.js";
import type { Result } from "../domain/result.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { restoreInterruptedStage, stageFiles } from "./InventionFileStage.js";
import {
  currentProcessOwner,
  writeStageOwner,
} from "./InventionProcessOwner.js";

const readFailure = vi.hoisted(() => ({
  pending: undefined as { reason: unknown } | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readFile: (async (...args: Parameters<typeof actual.readFile>) => {
      const failure = readFailure.pending;
      if (
        failure !== undefined &&
        typeof args[0] === "string" &&
        args[0].endsWith("red-pending.json")
      ) {
        readFailure.pending = undefined;
        throw failure.reason;
      }
      return actual.readFile(...args);
    }) as typeof actual.readFile,
  };
});

const setup = async () => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await writeFile(join(workspace, "a.txt"), "alpha");
  await writeFile(join(workspace, "b.txt"), "beta");
  return workspace;
};
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

describe("stageFiles", () => {
  it("returns absolute targets and writes the marker and backups", async () => {
    const workspace = await setup();
    const staged = await stageFiles(workspace, ["a.txt", "b.txt"]);
    if (!staged.ok) throw staged.error;
    expect(
      staged.value.map((t) => t.endsWith("a.txt") || t.endsWith("b.txt")),
    ).toEqual([true, true]);
    const marker = JSON.parse(
      await readFile(join(workspace, ".ia", "red-pending.json"), "utf8"),
    ) as { entries: { file: string; backup: string }[] };
    expect(marker.entries.map((m) => m.file)).toEqual(["a.txt", "b.txt"]);
    expect(
      await readFile(join(workspace, marker.entries[1]?.backup ?? ""), "utf8"),
    ).toBe("beta");
  });

  it("refuses outside paths and missing files, leaving nothing staged", async () => {
    const workspace = await setup();
    for (const file of ["../x.txt", "missing.txt"]) {
      expect((await stageFiles(workspace, [file])).ok).toBe(false);
    }
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
    expect(await exists(join(workspace, ".ia", "red"))).toBe(false);
  });

  it("names the missing file and keeps another run's backups on contention", async () => {
    const workspace = await setup();
    const failed = await stageFiles(workspace, ["b.txt", "missing.txt"]);
    expect(messageOf(failed)).toBe(
      "The staged files could not be backed up (ENOENT: missing.txt).",
    );
    const first = await stageFiles(workspace, ["a.txt"]);
    if (!first.ok) throw first.error;
    const second = await stageFiles(workspace, ["b.txt"]);
    expect(messageOf(second)).toContain("under way");
    const marker = JSON.parse(
      await readFile(join(workspace, ".ia", "red-pending.json"), "utf8"),
    ) as { entries: { backup: string }[] };
    expect(
      await readFile(join(workspace, marker.entries[0]?.backup ?? ""), "utf8"),
    ).toBe("alpha");
  });
});

describe("restoreInterruptedStage after a finished run", () => {
  it("restores changed files and clears marker and run directory", async () => {
    const workspace = await setup();
    const staged = await stageFiles(workspace, ["a.txt"], "own");
    if (!staged.ok) throw staged.error;
    await writeFile(join(workspace, "a.txt"), "mutated");
    const done = await restoreInterruptedStage(workspace, "own");
    expect(done).toEqual({ ok: true, value: 1 });
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("alpha");
    expect(await exists(join(workspace, ".ia", "red"))).toBe(false);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
  });
});

describe("restoreInterruptedStage ownership", () => {
  const staged = async () => {
    const workspace = await setup();
    const result = await stageFiles(workspace, ["a.txt"], "first");
    if (!result.ok) throw result.error;
    await writeFile(join(workspace, "a.txt"), "");
    const marker = join(workspace, ".ia", "red-pending.json");
    const record = JSON.parse(await readFile(marker, "utf8"));
    return { workspace, marker, record };
  };

  it("requires the matching call even when both checks share a pid", async () => {
    const { workspace } = await staged();
    expect((await restoreInterruptedStage(workspace, "second")).ok).toBe(false);
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("");
    expect(await restoreInterruptedStage(workspace, "first")).toEqual({
      ok: true,
      value: 1,
    });
  });

  it("keeps backup evidence when a new marker loses its owner", async () => {
    const { workspace, marker, record } = await staged();
    await writeFile(marker, JSON.stringify({ entries: record.entries }));
    const result = await restoreInterruptedStage(workspace);
    expect(messageOf(result)).toContain("malformed");
    expect(await exists(marker)).toBe(true);
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("");
    const backup = join(workspace, record.entries[0].backup);
    expect(await readFile(backup, "utf8")).toBe("alpha");
  });

  it("restores a copied marker without changing the live original", async () => {
    const { workspace } = await staged();
    const copy = await createTestTempDirectory("rea-invention-copy-");
    await cp(workspace, copy, { recursive: true });
    expect(await restoreInterruptedStage(copy)).toEqual({ ok: true, value: 1 });
    expect(await readFile(join(copy, "a.txt"), "utf8")).toBe("alpha");
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("");
  });

  it.skipIf(process.platform !== "linux")(
    "recovers a dead generation once",
    async () => {
      const { workspace, marker, record } = await staged();
      const owner = await currentProcessOwner();
      const started = owner.started === "1" ? "2" : "1";
      const dead = { ...owner, started };
      await writeFile(marker, JSON.stringify({ ...record, owner: dead }));
      const reads = await Promise.all([
        restoreInterruptedStage(workspace),
        restoreInterruptedStage(workspace),
      ]);
      const counts = reads.map((read) => read.ok && read.value);
      expect(counts.toSorted()).toEqual([0, 1]);
      expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("alpha");
    },
  );

  it("preserves the marker when a backup is unavailable and permits retry", async () => {
    const { workspace, marker, record } = await staged();
    const backup = join(workspace, record.entries[0].backup);
    const moved = join(workspace, "away");
    await rename(backup, moved);
    expect((await restoreInterruptedStage(workspace, "first")).ok).toBe(false);
    expect(await exists(marker)).toBe(true);
    await rename(moved, backup);
    expect((await restoreInterruptedStage(workspace, "first")).ok).toBe(true);
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("alpha");
  });

  it("keeps the stage until the owner verifies restoration", async () => {
    const { workspace, marker, record } = await staged();
    const backup = join(workspace, record.entries[0].backup);
    const verify = async (file: string) => {
      expect(await readFile(file, "utf8")).toBe("alpha");
      expect(await exists(marker)).toBe(true);
      return false;
    };
    const result = await restoreInterruptedStage(workspace, "first", verify);
    expect(messageOf(result)).toContain("could not be restored exactly");
    expect(await exists(marker)).toBe(true);
    expect(await readFile(backup, "utf8")).toBe("alpha");
    expect((await restoreInterruptedStage(workspace, "first")).ok).toBe(true);
  });

  it("only sweeps orphan backups of verifiably dead owners", async () => {
    const workspace = await setup();
    const red = join(workspace, ".ia", "red");
    const live = join(red, "live");
    await mkdir(live, { recursive: true });
    await writeStageOwner(live);
    const old = join(red, "old");
    await mkdir(old);
    await writeFile(join(old, "owner.json"), "{");
    await restoreInterruptedStage(workspace);
    expect(await exists(live)).toBe(true);
    expect(await exists(old)).toBe(true);
  });
});

describe("restoreInterruptedStage", () => {
  it("restores nothing without a marker", async () => {
    const workspace = await setup();
    expect(await restoreInterruptedStage(workspace)).toEqual({
      ok: true,
      value: 0,
    });
  });

  it("refuses a corrupt marker and keeps it", async () => {
    const workspace = await setup();
    await mkdir(join(workspace, ".ia"), { recursive: true });
    await writeFile(join(workspace, ".ia", "red-pending.json"), "{nope");
    const result = await restoreInterruptedStage(workspace);
    expect(result.ok).toBe(false);
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(true);
  });
});

const messageOf = (result: Result<unknown, AnalysisError>) =>
  result.ok ? undefined : result.error.userMessage;

describe("stageFiles containment", () => {
  it("refuses the workspace root itself as outside the workspace", async () => {
    const workspace = await setup();
    const result = await stageFiles(workspace, ["."]);
    expect(messageOf(result)).toContain("outside the workspace");
  });

  it("refuses an existing file beyond the workspace before backing anything up", async () => {
    const workspace = await setup();
    const other = await createTestTempDirectory("rea-invention-");
    await writeFile(join(other, "o.txt"), "outside");
    const result = await stageFiles(workspace, [
      relative(workspace, join(other, "o.txt")),
    ]);
    expect(result.ok).toBe(false);
    expect(messageOf(result)).toContain("outside the workspace");
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(
      false,
    );
  });
});

describe("restoreInterruptedStage marker containment", () => {
  const writeMarker = async (
    workspace: string,
    entries: { file: string; backup: string }[],
  ) => {
    await mkdir(join(workspace, ".ia", "red", "run"), { recursive: true });
    await writeFile(join(workspace, ".ia", "red", "run", "0"), "restored");
    await writeFile(
      join(workspace, ".ia", "red-pending.json"),
      JSON.stringify(entries),
    );
  };
  const backup = join(".ia", "red", "run", "0");

  it("refuses a marker file outside the workspace without writing it", async () => {
    const workspace = await setup();
    const other = await createTestTempDirectory("rea-invention-");
    const target = join(other, "o.txt");
    await writeFile(target, "outside");
    await writeMarker(workspace, [
      { file: relative(workspace, target), backup },
    ]);
    const result = await restoreInterruptedStage(workspace);
    expect(messageOf(result)).toContain("malformed");
    expect(await readFile(target, "utf8")).toBe("outside");
    expect(await exists(join(workspace, ".ia", "red-pending.json"))).toBe(true);
  });

  it("refuses a marker file that is the workspace itself as malformed", async () => {
    const workspace = await setup();
    await writeMarker(workspace, [{ file: ".", backup }]);
    const result = await restoreInterruptedStage(workspace);
    expect(messageOf(result)).toContain("malformed");
  });

  it("refuses a marker backup outside the run directory", async () => {
    const workspace = await setup();
    await writeMarker(workspace, [{ file: "a.txt", backup: "b.txt" }]);
    const result = await restoreInterruptedStage(workspace);
    expect(messageOf(result)).toContain("malformed");
    expect(await readFile(join(workspace, "a.txt"), "utf8")).toBe("alpha");
  });
});

describe("restoreInterruptedStage marker read failures", () => {
  it("refuses an unreadable marker whose error carries a non-ENOENT code", async () => {
    const workspace = await setup();
    await mkdir(join(workspace, ".ia", "red-pending.json"), {
      recursive: true,
    });
    const result = await restoreInterruptedStage(workspace);
    expect(messageOf(result)).toContain("could not be read");
  });

  it("refuses, rather than throwing, when the read fails with a non-object", async () => {
    for (const reason of [null, "boom"]) {
      const workspace = await setup();
      readFailure.pending = { reason };
      const result = await restoreInterruptedStage(workspace);
      expect(messageOf(result)).toContain("could not be read");
    }
  });

  it("treats an error object without a code as unreadable", async () => {
    const workspace = await setup();
    readFailure.pending = { reason: new Error("no code") };
    const result = await restoreInterruptedStage(workspace);
    expect(messageOf(result)).toContain("could not be read");
  });
});
