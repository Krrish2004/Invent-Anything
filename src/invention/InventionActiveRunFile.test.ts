import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  activeRunOf,
  type ActiveRun,
} from "../domain/invention/inventionRunOwners.js";
import * as observations from "../process/ProcessOwnershipObservation.js";
import * as tokens from "../process/ProcessRunTokenObservations.js";
import {
  clearInventionActiveRun,
  endRunProcesses,
  inventionStopRequested,
  noteInventionActiveRun,
  readInventionActiveRuns,
} from "./InventionActiveRunFile.js";
import { currentProcessOwner } from "./InventionProcessOwner.js";

const onLinux = process.platform === "linux";
const AT = "2026-11-27T10:00:00.000Z";

/** A workspace that has `.ia/`, as every started invention has. */
const setup = async (): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await mkdir(join(workspace, ".ia"));
  return workspace;
};
const record = async (command: readonly string[]): Promise<ActiveRun> =>
  activeRunOf(randomUUID(), command, await currentProcessOwner(), AT);
const read = async (workspace: string): Promise<readonly ActiveRun[]> => {
  const result = await readInventionActiveRuns(workspace, "test");
  if (!result.ok) throw result.error;
  return result.value;
};
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

describe("active run records", () => {
  it("notes a run, reads it back and clears it", async () => {
    const workspace = await setup();
    const brief = join(workspace, ".ia", "briefs", "1.2.md");
    const run = await record(["node", "builder.mjs", brief]);
    await noteInventionActiveRun(workspace, run);
    expect(await read(workspace)).toEqual([run]);
    expect(run).toMatchObject({ kind: "builder", node_id: "1.2" });
    await clearInventionActiveRun(workspace, run.run_id);
    expect(await read(workspace)).toEqual([]);
  });

  it("keeps the records of several runs apart and leaves no other file", async () => {
    const workspace = await setup();
    const runs = [await record(["make", "test"]), await record(["make"])];
    for (const run of runs) await noteInventionActiveRun(workspace, run);
    const names = await readdir(join(workspace, ".ia", "active"));
    expect(names.toSorted()).toEqual(
      runs.map((run) => `${run.run_id}.json`).toSorted(),
    );
    await clearInventionActiveRun(workspace, runs[0]?.run_id ?? "");
    expect(await read(workspace)).toEqual([runs[1]]);
  });

  it("reads a missing folder as no runs", async () => {
    expect(await read(await setup())).toEqual([]);
  });

  it("writes nothing in a folder that has no .ia", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await noteInventionActiveRun(workspace, await record(["make", "test"]));
    expect(await exists(join(workspace, ".ia"))).toBe(false);
    expect(await read(workspace)).toEqual([]);
  });

  it("passes over a run that is no record, without throwing", async () => {
    const workspace = await setup();
    const run = await record(["make", "test"]);
    await noteInventionActiveRun(workspace, { ...run, run_id: "../escape" });
    await noteInventionActiveRun(workspace, { ...run, command: [] });
    expect((await read(workspace)).map((kept) => kept.command)).toEqual([[]]);
    expect(await exists(join(workspace, ".ia", "escape.json"))).toBe(false);
  });

  it("skips a file that is no record and one filed under another id", async () => {
    const workspace = await setup();
    const good = await record(["make", "test"]);
    const moved = await record(["make", "boot"]);
    await noteInventionActiveRun(workspace, good);
    const folder = join(workspace, ".ia", "active");
    await writeFile(join(folder, "broken.json"), "{nope");
    await writeFile(join(folder, "empty.json"), "{}");
    await writeFile(join(folder, "notes.txt"), JSON.stringify(good));
    await writeFile(
      join(folder, `${randomUUID()}.json`),
      JSON.stringify(moved),
    );
    expect(await read(workspace)).toEqual([good]);
  });

  it("clears nothing for an id that is none, and never throws", async () => {
    const workspace = await setup();
    await writeFile(join(workspace, ".ia", "stop.json"), "{}");
    await clearInventionActiveRun(workspace, "../stop");
    await clearInventionActiveRun(workspace, randomUUID());
    expect(await exists(join(workspace, ".ia", "stop.json"))).toBe(true);
  });

  it("refuses an incomplete inventory if a run record cannot be read", async () => {
    const workspace = await setup();
    const file = join(workspace, ".ia", "active", `${randomUUID()}.json`);
    await mkdir(file, { recursive: true });
    const read = await readInventionActiveRuns(workspace, "test");
    expect(read.ok).toBe(false);
    expect(await exists(file)).toBe(true);
  });

  it("reports a failed scan and rejects a failed removal", async () => {
    const workspace = await setup();
    await writeFile(join(workspace, ".ia", "active"), "a file");
    const result = await readInventionActiveRuns(workspace, "test");
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.userMessage).toContain("Cannot read active runs");
    await noteInventionActiveRun(workspace, await record(["make", "test"]));
    await expect(
      clearInventionActiveRun(workspace, randomUUID()),
    ).rejects.toThrow();
  });
});

describe("endRunProcesses", () => {
  it.skipIf(!onLinux)(
    "keeps an unverified carrier for retry without signaling",
    async () => {
      const runId = randomUUID();
      const candidate = {
        pid: 123,
        parentPid: 1,
        processGroupId: 123,
        state: "R",
        command: "node",
      };
      const listed = vi
        .spyOn(tokens, "readRunTokenCarriers")
        .mockResolvedValue([candidate]);
      const facts = vi
        .spyOn(observations, "readProcessOwnershipFacts")
        .mockResolvedValue([
          {
            process: candidate,
            state: "replaced",
            token: { state: "readable", runId },
            identityBefore: { state: "readable", identity: "old" },
            identityAfter: { state: "readable", identity: "new" },
          },
        ]);
      const send = vi
        .spyOn(observations, "signalProcessWithStartIdentity")
        .mockResolvedValue("unverified");
      try {
        await expect(endRunProcesses(runId)).rejects.toThrow(/identity/u);
        expect(send).not.toHaveBeenCalled();
      } finally {
        listed.mockRestore();
        facts.mockRestore();
        send.mockRestore();
      }
    },
  );

  it.skipIf(!onLinux)(
    "ends a child that carries the run token (skipped off Linux, where /proc is not read)",
    async () => {
      const runId = randomUUID();
      const env = { ...process.env, REA_PROCESS_RUN_ID: runId };
      const waits = "setInterval(() => {}, 1000);";
      const child = spawn(process.execPath, ["-e", waits], {
        env,
        stdio: "ignore",
      });
      onTestFinished(() => {
        child.kill("SIGKILL");
      });
      const exit = once(child, "exit");
      expect(await endRunProcesses(runId)).toBe(1);
      expect(await exit).toEqual([null, "SIGKILL"]);
      expect(await endRunProcesses(runId)).toBe(0);
    },
  );

  it("ends nothing for an unknown id or for a text that is no run id", async () => {
    expect(await endRunProcesses(randomUUID())).toBe(0);
    expect(await endRunProcesses("")).toBe(0);
    expect(await endRunProcesses("PATH")).toBe(0);
  });
});

describe("inventionStopRequested", () => {
  it("is true once .ia/stop exists", async () => {
    const workspace = await setup();
    expect(await inventionStopRequested(workspace)).toBe(false);
    await writeFile(join(workspace, ".ia", "stop"), "");
    expect(await inventionStopRequested(workspace)).toBe(true);
  });

  it("is false in a folder that has no .ia", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await inventionStopRequested(workspace)).toBe(false);
  });
});
