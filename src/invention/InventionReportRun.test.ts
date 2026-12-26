import { mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { AnalysisCancelledError } from "../domain/analysisErrorCore.js";
import { runInventionReport } from "./InventionReportRun.js";

const reportDirs = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith("ia-report-"));

describe("runInventionReport", () => {
  it("clears the run record and temporary report on cancellation", async () => {
    const workspace = await createTestTempDirectory("rea-report-");
    await mkdir(join(workspace, ".ia"));
    const before = await reportDirs();
    const result = await runInventionReport(
      workspace,
      [process.execPath, "-e", "process.exit(0)", "{report}"],
      20_000,
      AbortSignal.abort(),
    );
    expect(!result.ok && result.error).toBeInstanceOf(AnalysisCancelledError);
    expect(await readdir(join(workspace, ".ia", "active"))).toEqual([]);
    expect(await reportDirs()).toEqual(before);
  });
  it("passes the report path, returns the report text and removes the file", async () => {
    const workspace = await createTestTempDirectory("rea-report-");
    const before = await reportDirs();
    const result = await runInventionReport(
      workspace,
      [
        process.execPath,
        "-e",
        "require('fs').writeFileSync(process.argv[1], 'hello')",
        "{report}",
      ],
      20_000,
    );
    if (!result.ok) throw result.error;
    expect(result.value.report).toBe("hello");
    expect(result.value.run.exit_code).toBe(0);
    expect(await reportDirs()).toEqual(before);
  });

  it("returns a null report when the command writes none", async () => {
    const workspace = await createTestTempDirectory("rea-report-");
    const result = await runInventionReport(
      workspace,
      [process.execPath, "-e", "process.exit(3)", "{report}"],
      20_000,
    );
    if (!result.ok) throw result.error;
    expect(result.value.report).toBeNull();
    expect(result.value.run.exit_code).toBe(3);
  });
});
