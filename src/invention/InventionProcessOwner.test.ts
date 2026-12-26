import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { processOwnerSchema } from "../domain/invention/inventionRunOwners.js";
import {
  currentProcessOwner,
  isOwnerAlive,
  STAGE_OWNER_FILE,
  stageOwnerDead,
  writeStageOwner,
} from "./InventionProcessOwner.js";

const onLinux = process.platform === "linux";
const NOT_OWNERS = ["{nope", "[]", '{"pid":0,"started":""}', '{"pid":7}'];
const dir = () => createTestTempDirectory("rea-invention-");

/** The pid of a child that ran to its end and was reaped, so no process answers for it. */
const exitedPid = async (): Promise<number> => {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await once(child, "exit");
  if (child.pid === undefined) throw new Error("The child did not start.");
  return child.pid;
};

describe("currentProcessOwner", () => {
  it("names this process the same way on every call", async () => {
    const owner = await currentProcessOwner();
    expect(owner.pid).toBe(process.pid);
    expect(processOwnerSchema.safeParse(owner).success).toBe(true);
    expect(await currentProcessOwner()).toEqual(owner);
  });

  it.skipIf(!onLinux)(
    "knows its start time (skipped off Linux, where /proc does not tell it)",
    async () => {
      expect((await currentProcessOwner()).started).toMatch(/^\d+$/u);
    },
  );
});

describe("isOwnerAlive", () => {
  it("finds the current owner alive", async () => {
    expect(await isOwnerAlive(await currentProcessOwner())).toBe(true);
  });

  it("keeps ownership when the start time is missing or malformed", async () => {
    const pid = await exitedPid();
    for (const started of ["", "unknown", "0", "0001"])
      expect(await isOwnerAlive({ pid, started })).toBe(true);
  });

  it.skipIf(!onLinux)(
    "recognizes a reaped owner with a start time",
    async () => {
      const pid = await exitedPid();
      expect(await isOwnerAlive({ pid, started: "12345" })).toBe(false);
    },
  );

  it.skipIf(!onLinux)(
    "finds its own pid with another start time dead (skipped off Linux, where no start time is known)",
    async () => {
      const { pid, started } = await currentProcessOwner();
      const other = started === "1" ? "2" : "1";
      expect(await isOwnerAlive({ pid, started: other })).toBe(false);
    },
  );

  it("cannot establish that an invalid owner is dead", async () => {
    for (const pid of [0, -1, 1.5, Number.NaN])
      expect(await isOwnerAlive({ pid, started: "1" })).toBe(true);
  });
});

describe("the owner file of a stage", () => {
  it("names this process, which is alive", async () => {
    const runDir = await dir();
    await writeStageOwner(runDir);
    const text = await readFile(join(runDir, STAGE_OWNER_FILE), "utf8");
    expect(JSON.parse(text)).toEqual(await currentProcessOwner());
    expect(await stageOwnerDead(runDir)).toBe(false);
  });

  it("preserves folders with missing ownership evidence", async () => {
    const runDir = await dir();
    expect(await stageOwnerDead(runDir)).toBe(false);
    expect(await stageOwnerDead(join(runDir, "gone"))).toBe(false);
  });

  it("preserves folders whose owner cannot be read", async () => {
    const runDir = await dir();
    const file = join(runDir, STAGE_OWNER_FILE);
    for (const text of NOT_OWNERS) {
      await writeFile(file, text);
      expect(await stageOwnerDead(runDir)).toBe(false);
    }
    const other = await dir();
    await mkdir(join(other, STAGE_OWNER_FILE));
    expect(await stageOwnerDead(other)).toBe(false);
  });

  it.skipIf(!onLinux)("is dead when it names an exited owner", async () => {
    const runDir = await dir();
    const owner = { pid: await exitedPid(), started: "12345" };
    await writeFile(join(runDir, STAGE_OWNER_FILE), JSON.stringify(owner));
    expect(await stageOwnerDead(runDir)).toBe(true);
  });

  it("fails when the run folder does not exist, so a stage is refused", async () => {
    const runDir = join(await dir(), "gone");
    await expect(writeStageOwner(runDir)).rejects.toThrow();
  });
});
