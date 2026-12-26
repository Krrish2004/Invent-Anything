import { describe, expect, it } from "vitest";
import type { InventionBuildFile } from "../../domain/invention/inventionLedger.js";
import {
  inventionBuildReportSchema,
  type InventionTestRun,
} from "../../domain/invention/inventionResults.js";
import { buildVerdict } from "./InventionBuildVerdict.js";

const digest = "a".repeat(64);
const files: InventionBuildFile[] = [
  { path: "src/a.ts", sha256: digest, loc: 30 },
  { path: "src/b.ts", sha256: digest, loc: 12 },
];
const test_files: InventionBuildFile[] = [
  { path: "src/a.test.ts", sha256: digest, loc: 99 },
];
const test_command = ["npm", "test"];
const baseRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 250,
  timed_out: false,
  output_tail: "ok",
};

const verdict = (run: Partial<InventionTestRun>) =>
  buildVerdict({
    files,
    test_files,
    test_command,
    run: { ...baseRun, ...run },
  });

describe("buildVerdict", () => {
  it("passes on exit code 0", () => {
    const { outcome, report } = verdict({});
    expect(outcome.passed).toBe(true);
    expect(report.passed).toBe(true);
  });

  it("fails on a non-zero exit code", () => {
    const { outcome, report } = verdict({ exit_code: 1 });
    expect(outcome.passed).toBe(false);
    expect(report.passed).toBe(false);
    expect(outcome.exit_code).toBe(1);
  });

  it("fails on a timeout even when the exit code is 0", () => {
    const { outcome, report } = verdict({ timed_out: true });
    expect(outcome.passed).toBe(false);
    expect(report.passed).toBe(false);
  });

  it("fails on a null exit code", () => {
    const { outcome, report } = verdict({ exit_code: null });
    expect(outcome.passed).toBe(false);
    expect(outcome.exit_code).toBeNull();
    expect(report.passed).toBe(false);
  });

  it("copies run timing and inputs into the outcome", () => {
    const { outcome } = verdict({ duration_ms: 777 });
    expect(outcome).toEqual({
      passed: true,
      files,
      test_files,
      test_command,
      exit_code: 0,
      duration_ms: 777,
    });
  });

  it("sums loc over implementation files only and validates the report", () => {
    const { report } = verdict({ output_tail: "tail" });
    expect(report.loc).toBe(42);
    expect(report).toEqual({
      ...baseRun,
      output_tail: "tail",
      passed: true,
      loc: 42,
    });
    expect(inventionBuildReportSchema.safeParse(report).success).toBe(true);
  });

  it("does not mutate its input", () => {
    const run = { ...baseRun };
    buildVerdict({ files, test_files, test_command, run });
    expect(run).toEqual(baseRun);
    expect(files).toHaveLength(2);
  });
});
