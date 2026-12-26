import { describe, expect, it } from "vitest";

import { BOOT_SUCCESS_STATUS } from "../../../src/domain/invention/inventionBootRun.js";
import {
  BOOT_VERDICT_CASES,
  verdictFailure,
} from "../../fixtures/inventionBootVerdictCases.js";
import {
  haveKernelTools,
  kernelWorkspace,
  make,
  recipeErrorLines,
} from "../../fixtures/inventionKernelFixture.js";
import { verdictKernel } from "../../fixtures/inventionKernelVerdictFixture.js";

/** The expect file of the real kernel, by the name the Makefile gives it. */
const EXPECT_PATH = "tests/boot_kernel.expect";

/**
 * The part of a failure text that both paths print word for word: a status reason names the
 * meaning of the status in the harness and prints its own legend in the Makefile, both after the
 * same opening parenthesis; every other reason stands as both paths print it.
 */
const sharedPrefix = (failure: string): string => {
  const open = failure.indexOf("(");
  return open < 0 ? failure : failure.slice(0, open + 1);
};

const TITLE =
  "skipped without make, cc -m32, ld, ar, awk, timeout and qemu-system-i386 on PATH";

describe.skipIf(!haveKernelTools)(
  `kernel workspace verdicts: one real boot per case of the shared table (${TITLE})`,
  () => {
    for (const testCase of BOOT_VERDICT_CASES) {
      it(`boots the verdict case "${testCase.title}"`, async () => {
        const workspace = await kernelWorkspace(
          verdictKernel(testCase),
          testCase.expect,
        );
        const booted = make(workspace, "boot");
        if (testCase.failure === null) {
          expect(booted.status, testCase.title).toBe(0);
          expect(booted.stdout + booted.stderr, testCase.title).toBe("");
          return;
        }
        expect(booted.status, testCase.title).not.toBe(0);
        const expected = verdictFailure(testCase, EXPECT_PATH);
        if (expected === null)
          throw new Error(
            `${testCase.title}: a failing case has no failure text`,
          );
        const last = recipeErrorLines(booted.stderr)
          .filter((line) => line.startsWith("FAIL boot "))
          .at(-1);
        expect(last, booted.stderr).toBeDefined();
        expect(
          last?.startsWith(`FAIL boot kernel: ${sharedPrefix(expected)}`),
          `${testCase.title}: ${last ?? ""}`,
        ).toBe(true);
      }, 60_000);
    }

    it("shares the default success status with the Makefile's own rule", () => {
      const passing = BOOT_VERDICT_CASES.filter(
        (testCase) => testCase.failure === null,
      );
      expect(passing.length).toBeGreaterThan(0);
      for (const testCase of passing)
        expect(testCase.status, testCase.title).toBe(BOOT_SUCCESS_STATUS);
    });
  },
);
