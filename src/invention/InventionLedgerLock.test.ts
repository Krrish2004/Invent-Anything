import { mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { refusalFault } from "../domain/invention/inventionRunFault.js";
import { withLedgerLock } from "./InventionLedgerLock.js";
import { currentProcessOwner } from "./InventionProcessOwner.js";

const DEAD_PID = 2147483646;
const lockPath = (workspace: string): string => join(workspace, ".ia", "lock");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
const plantLock = async (workspace: string, pid: number) => {
  await mkdir(join(workspace, ".ia"), { recursive: true });
  await writeFile(lockPath(workspace), JSON.stringify({ pid, at: 0 }));
};

describe("withLedgerLock", () => {
  it("runs the task, returns its value, and removes the lock", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-ok-");
    const result = await withLedgerLock(workspace, "op", async () => {
      const held = JSON.parse(await readFile(lockPath(workspace), "utf8"));
      expect(held).toMatchObject(await currentProcessOwner());
      return 7;
    });
    expect(result).toEqual({ ok: true, value: 7 });
    expect(await exists(lockPath(workspace))).toBe(false);
  });

  it("serialises two concurrent tasks", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-mutex-");
    const order: string[] = [];
    const run = (name: string) =>
      withLedgerLock(workspace, "op", async () => {
        order.push(`${name}:start`);
        await sleep(60);
        order.push(`${name}:end`);
      });
    const results = await Promise.all([run("a"), run("b")]);
    expect(results.every((result) => result.ok)).toBe(true);
    const first = order[0]?.split(":")[0];
    const second = first === "a" ? "b" : "a";
    expect(order).toEqual([
      `${first}:start`,
      `${first}:end`,
      `${second}:start`,
      `${second}:end`,
    ]);
  });

  it.skipIf(process.platform !== "linux")(
    "recovers a replaced generation",
    async () => {
      const workspace = await createTestTempDirectory("rea-ia-lock-dead-");
      await mkdir(join(workspace, ".ia"));
      const owner = await currentProcessOwner();
      const started = owner.started === "1" ? "2" : "1";
      await writeFile(
        lockPath(workspace),
        JSON.stringify({ ...owner, started }),
      );
      const result = await withLedgerLock(workspace, "op", async () => "done");
      expect(result).toEqual({ ok: true, value: "done" });
      expect(await exists(lockPath(workspace))).toBe(false);
    },
  );

  it("does not break a live fresh lock and refuses on timeout", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-live-");
    await plantLock(workspace, process.pid);
    let ran = false;
    const result = await withLedgerLock(
      workspace,
      "op",
      async () => {
        ran = true;
      },
      { timeoutMs: 100 },
    );
    expect(ran).toBe(false);
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error._tag).toBe("AnalysisInputError");
    expect(result.error.userMessage).toContain(lockPath(workspace));
    expect(result.error.userMessage).toContain(String(process.pid));
    expect(result.error).toMatchObject({
      conformsToInputContract: true,
      issues: [{ path: ["workspace"], observed: { fault: "ledger_locked" } }],
    });
    expect(refusalFault(result.error)).toEqual({
      class: "workspace_busy",
      detail: result.error.userMessage,
    });
    expect(await exists(lockPath(workspace))).toBe(true);
  });

  it("preserves a live lock older than staleMs", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-old-");
    await mkdir(join(workspace, ".ia"));
    const owner = await currentProcessOwner();
    await writeFile(lockPath(workspace), JSON.stringify(owner));
    const past = new Date(Date.now() - 10_000);
    await utimes(lockPath(workspace), past, past);
    const result = await withLedgerLock(workspace, "op", async () => 1, {
      staleMs: 1_000,
      timeoutMs: 30,
    });
    expect(result.ok).toBe(false);
    expect(await exists(lockPath(workspace))).toBe(true);
  });

  it("never steals a legacy pid-only lock or an old malformed lock", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-junk-");
    await plantLock(workspace, DEAD_PID);
    const refused = await withLedgerLock(workspace, "op", async () => 1, {
      timeoutMs: 80,
    });
    expect(refused.ok).toBe(false);
    await writeFile(lockPath(workspace), "not json");
    const past = new Date(Date.now() - 10_000);
    await utimes(lockPath(workspace), past, past);
    const result = await withLedgerLock(workspace, "op", async () => 2, {
      staleMs: 1_000,
      timeoutMs: 30,
    });
    expect(result.ok).toBe(false);
    expect(await readFile(lockPath(workspace), "utf8")).toBe("not json");
  });

  it("does not release a successor's lock, even in the same process", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-new-");
    const owner = await currentProcessOwner();
    const next = JSON.stringify({ ...owner, id: "next" });
    await withLedgerLock(workspace, "op", () =>
      writeFile(lockPath(workspace), next),
    );
    expect(await readFile(lockPath(workspace), "utf8")).toBe(next);
  });

  it("removes the lock and rethrows when the task throws", async () => {
    const workspace = await createTestTempDirectory("rea-ia-lock-throw-");
    await expect(
      withLedgerLock(workspace, "op", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await exists(lockPath(workspace))).toBe(false);
    const again = await withLedgerLock(workspace, "op", async () => "ok");
    expect(again).toEqual({ ok: true, value: "ok" });
  });
});
