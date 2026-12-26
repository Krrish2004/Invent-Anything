import { describe, expect, it } from "vitest";

import {
  BOOT_VERDICT_CASES,
  verdictFailure,
  type BootVerdictCase,
} from "../../../tests/fixtures/inventionBootVerdictCases.js";
import { bootReport, type BootOutcome } from "./inventionBootReport.js";
import {
  BOOT_SUCCESS_STATUS,
  bootExitResult,
  matchBootExpect,
  type BootExit,
} from "./inventionBootRun.js";

const NAME = "kernel";
const EXPECT_PATH = "tests/boot_kernel.expect";

const exitOf = (testCase: BootVerdictCase): BootExit => ({
  status: testCase.status,
  signal: null,
  timedOut: false,
});

/** The QEMU status an ending produces: 2n+1 for a code up to 126, 253 above, 255, and 0. */
const statusOf = (ending: BootVerdictCase["ending"]): number => {
  if (ending === "return") return 255;
  if (ending === "reset") return 0;
  return ending <= 126 ? 2 * ending + 1 : 253;
};

const resultsOf = (testCase: BootVerdictCase): BootOutcome => ({
  expect: matchBootExpect(testCase.expect, testCase.serial, EXPECT_PATH),
  exit: bootExitResult(exitOf(testCase), BOOT_SUCCESS_STATUS),
  frames: 0,
  frameFailures: [],
  fault: null,
  serial: testCase.serial,
});

describe("BOOT_VERDICT_CASES", () => {
  it("gives every case without a frame the verdict of the table", () => {
    for (const testCase of BOOT_VERDICT_CASES) {
      const results = resultsOf(testCase);
      if (testCase.frame !== undefined) {
        // The frame rule fails the run where only a frame file can answer it.
        expect(results.expect.ok, testCase.title).toBe(true);
        expect(results.exit.ok, testCase.title).toBe(true);
        continue;
      }
      const failure = verdictFailure(testCase, EXPECT_PATH);
      if (failure !== null && failure.startsWith("QEMU exit status")) {
        expect(results.exit.ok, testCase.title).toBe(false);
        if (!results.exit.ok)
          expect(results.exit.error, testCase.title).toBe(failure);
      }
      if (
        failure !== null &&
        (failure.startsWith("missing line:") ||
          failure.endsWith("has no expected line"))
      ) {
        expect(results.expect.ok, testCase.title).toBe(false);
        if (!results.expect.ok)
          expect(results.expect.error, testCase.title).toBe(failure);
      }
      const report = bootReport(results, NAME);
      if (failure === null) {
        expect(report.passed, testCase.title).toBe(true);
        continue;
      }
      expect(report.passed, testCase.title).toBe(false);
      expect(report.lines.at(-1), testCase.title).toBe(
        `FAIL boot ${NAME}: ${failure}`,
      );
    }
  });

  it("gives every case the status its ending produces", () => {
    for (const testCase of BOOT_VERDICT_CASES) {
      expect(statusOf(testCase.ending), testCase.title).toBe(testCase.status);
    }
  });

  it("keeps every serial text to printable ASCII, tab, CR and LF", () => {
    const allowed = (character: string): boolean => {
      const code = character.codePointAt(0) ?? 0;
      return (
        code === 9 || code === 10 || code === 13 || (code >= 32 && code <= 126)
      );
    };
    for (const testCase of BOOT_VERDICT_CASES) {
      for (const character of testCase.serial) {
        expect(
          allowed(character),
          `${testCase.title}: ${JSON.stringify(character)}`,
        ).toBe(true);
      }
    }
  });

  it("fills the expect path into the failure text, or gives null", () => {
    const path = "tests/boot_x.expect";
    for (const testCase of BOOT_VERDICT_CASES) {
      const failure = verdictFailure(testCase, path);
      if (testCase.failure === null) {
        expect(failure, testCase.title).toBeNull();
      } else {
        expect(failure, testCase.title).not.toContain("<expect>");
        if (testCase.failure.includes("<expect>"))
          expect(failure, testCase.title).toContain(path);
      }
    }
  });

  it("holds every case the design lists", () => {
    const failures = BOOT_VERDICT_CASES.flatMap((testCase) =>
      testCase.failure === null ? [] : [testCase.failure],
    );
    const held = (text: string): number =>
      failures.filter((failure) => failure === text).length;
    const starts = (text: string): boolean =>
      failures.some((failure) => failure.startsWith(text));
    expect(held("missing line: never printed")).toBe(1);
    expect(held("missing line: kernel ok")).toBe(1);
    expect(held("missing line: one")).toBe(1);
    expect(held("missing line:   kernel ok")).toBe(1);
    expect(held("<expect> has no expected line")).toBe(2);
    expect(starts("QEMU exit status 3 (")).toBe(true);
    expect(starts("QEMU exit status 253 (")).toBe(true);
    expect(starts("QEMU exit status 255 (")).toBe(true);
    expect(starts("QEMU exit status 0 (")).toBe(true);
    expect(
      held("frame shot was requested, but no frame file gives its expectation"),
    ).toBe(1);
    const passing = BOOT_VERDICT_CASES.filter(
      (testCase) => testCase.failure === null,
    );
    expect(passing.length).toBeGreaterThanOrEqual(4);
    expect(passing.some((testCase) => testCase.expect.includes("\r\n"))).toBe(
      true,
    );
    expect(passing.some((testCase) => testCase.serial.includes("\r\n"))).toBe(
      true,
    );
  });
});
