import { realpathSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  AnalysisCancelledError,
  AnalysisInputError,
} from "../domain/analysisErrorCore.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { isDecisionFault } from "../domain/invention/inventionDecisionFault.js";
import { refusalFault } from "../domain/invention/inventionRunFault.js";
import * as owned from "../process/OwnedCommand.js";
import * as active from "./InventionActiveRunFile.js";
import { runInventionTest } from "./InventionTestCommand.js";

const node = (script: string): readonly string[] => [
  process.execPath,
  "-e",
  script,
];

const runOk = async (script: string, timeoutMs = 20_000) => {
  const workspace = await createTestTempDirectory("rea-invention-");
  const result = await runInventionTest(workspace, node(script), timeoutMs);
  if (!result.ok) throw result.error;
  return { run: result.value, workspace };
};

const tracked = async () => {
  const workspace = await createTestTempDirectory("rea-active-test-");
  await mkdir(join(workspace, ".ia"));
  const records = async () => {
    const runs = await active.readInventionActiveRuns(workspace, "test");
    if (!runs.ok) throw runs.error;
    return runs.value;
  };
  return { workspace, records };
};

describe("test run ownership", () => {
  it("records the exact supervised token before launch and clears it on exit", async () => {
    const { workspace, records } = await tracked();
    const script = [
      "const fs = require('node:fs');",
      "const id = process.env.REA_PROCESS_RUN_ID;",
      "const files = fs.readdirSync('.ia/active');",
      "const record = JSON.parse(fs.readFileSync('.ia/active/' + id + '.json'));",
      "if (files.length !== 1 || record.run_id !== id) process.exit(2);",
      "console.log(JSON.stringify(record));",
    ].join("\n");
    const result = await runInventionTest(workspace, node(script), 20_000);
    if (!result.ok) throw result.error;
    expect(result.value.exit_code).toBe(0);
    expect(JSON.parse(result.value.output_tail)).toMatchObject({
      owner: { pid: process.pid },
      kind: "test",
    });
    expect(await records()).toEqual([]);
  });

  it("clears a timed out or cancelled run after supervision", async () => {
    const { workspace, records } = await tracked();
    const command = node("setInterval(() => {}, 1000)");
    const timeout = await runInventionTest(workspace, command, 300);
    expect(timeout.ok && timeout.value.timed_out).toBe(true);
    expect(await records()).toEqual([]);
    const cancelled = await runInventionTest(
      workspace,
      command,
      300,
      AbortSignal.abort(),
    );
    expect(!cancelled.ok && cancelled.error).toBeInstanceOf(
      AnalysisCancelledError,
    );
    expect(await records()).toEqual([]);
  });

  it("observes cancellation during final record removal", async () => {
    const { workspace, records } = await tracked();
    const controller = new AbortController();
    const clear = active.clearInventionActiveRun;
    const removal = vi
      .spyOn(active, "clearInventionActiveRun")
      .mockImplementationOnce(async (root, id) => {
        await clear(root, id);
        controller.abort("cancelled at cleanup");
      });
    try {
      const result = await runInventionTest(
        workspace,
        node("process.exit(0)"),
        20_000,
        controller.signal,
      );
      expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
      expect(await records()).toEqual([]);
    } finally {
      removal.mockRestore();
    }
  });

  it("retains incomplete cleanup until its supervisor succeeds on retry", async () => {
    const { workspace, records } = await tracked();
    const stop = vi
      .fn()
      .mockResolvedValueOnce({ status: "incomplete", reason: "busy" })
      .mockResolvedValueOnce({ status: "verified-cleanup" });
    const failure = new owned.OwnedCommandFailure(
      "timeout",
      "late",
      null,
      "busy",
      undefined,
      [],
      { stop } as never,
    );
    const launch = vi
      .spyOn(owned, "runOwnedCommand")
      .mockRejectedValueOnce(failure)
      .mockRejectedValueOnce(
        new owned.OwnedCommandFailure("cancelled", "aborted"),
      );
    try {
      const run = () => runInventionTest(workspace, ["test"], 100);
      expect((await run()).ok).toBe(false);
      expect(await records()).toHaveLength(1);
      expect((await run()).ok).toBe(false);
      expect(launch).toHaveBeenCalledTimes(1);
      expect(await records()).toHaveLength(1);
      await run();
      expect(stop).toHaveBeenCalledTimes(2);
      expect(launch).toHaveBeenCalledTimes(2);
      expect(await records()).toEqual([]);
    } finally {
      launch.mockRestore();
    }
  });
});

describe("test command spawn refusals", () => {
  it.each(["ENOMEM", "ENFILE", "EMFILE", "EAGAIN", "ENOENT"])(
    "classifies direct and wrapped %s errors by their code",
    async (code) => {
      const workspace = await createTestTempDirectory("rea-host-");
      const cause = Object.assign(new Error("spawn"), { code });
      const wrap = (options: ErrorOptions & { processError?: Error }) =>
        new owned.OwnedCommandFailure("process", "failed", null, null, options);
      const launch = vi.spyOn(owned, "runOwnedCommand");
      try {
        const failures = [
          cause,
          wrap({ cause }),
          wrap({ processError: cause }),
        ];
        for (const failure of failures) {
          launch.mockRejectedValueOnce(failure);
          const result = await runInventionTest(workspace, ["test"], 100);
          if (result.ok) throw new Error("expected a refusal");
          expect(isDecisionFault(result.error)).toBe(code === "ENOENT");
          expect(refusalFault(result.error)?.class).toBe(
            code === "ENOENT" ? undefined : "host_short",
          );
        }
      } finally {
        launch.mockRestore();
      }
    },
  );
});

describe("runInventionTest", () => {
  it("reports exit code zero", async () => {
    const { run } = await runOk("process.exit(0)");
    expect(run).toMatchObject({ exit_code: 0, timed_out: false });
    expect(Number.isInteger(run.duration_ms)).toBe(true);
  });

  it("reports a nonzero exit as ok", async () => {
    const { run } = await runOk("process.exit(3)");
    expect(run).toMatchObject({ exit_code: 3, timed_out: false });
  });

  it("puts stdout then stderr in the tail", async () => {
    const { run } = await runOk(
      "console.log('out-text'); console.error('err-text')",
    );
    expect(run.output_tail).toContain("out-text");
    expect(run.output_tail.indexOf("out-text")).toBeLessThan(
      run.output_tail.indexOf("err-text"),
    );
  });

  it("keeps only the last 4000 characters", async () => {
    const { run } = await runOk(
      "process.stdout.write('a'.repeat(9000) + 'END')",
    );
    expect(run.output_tail).toHaveLength(4000);
    expect(run.output_tail.endsWith("END")).toBe(true);
  });

  it("runs in the workspace", async () => {
    const { run, workspace } = await runOk("console.log(process.cwd())");
    expect(run.output_tail.trim()).toBe(realpathSync(workspace));
  });

  it("reports a timeout with partial output", async () => {
    const { run } = await runOk(
      "console.log('started'); setTimeout(() => {}, 10000)",
      1000,
    );
    expect(run).toMatchObject({ exit_code: null, timed_out: true });
    expect(run.output_tail).toContain("started");
  });

  it("refuses a missing executable naming it", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const result = await runInventionTest(workspace, ["no-such-exe-xyz"], 5000);
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
    expect(!result.ok && result.error.userMessage).toContain("no-such-exe-xyz");
  });

  it("refuses an empty command", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const result = await runInventionTest(workspace, [], 5000);
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisInputError);
  });

  it("maps an aborted signal to cancellation", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const result = await runInventionTest(
      workspace,
      node("process.exit(0)"),
      5000,
      AbortSignal.abort(),
    );
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
  });
});
