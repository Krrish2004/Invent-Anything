import { describe, expect, it } from "vitest";

import { runBoot } from "../../../src/cli/inventionBootCommand.js";
import { fakeQemuSite } from "../../fixtures/inventionBootFakeQemu.js";
import {
  BOOT_VERDICT_CASES,
  verdictFailure,
} from "../../fixtures/inventionBootVerdictCases.js";

/**
 * Every case of the shared verdict table, through `runBoot` with the fake emulator: the emulator
 * prints the serial text of the case and ends with the status of the case. The run passes exactly
 * when the case has no failure; else its last line is `FAIL boot <name>: ` followed by the failure
 * of the case, with the expect path filled in. A case whose serial asks for a frame runs with no
 * frame file, as the table gives it: the request is one of the failures then.
 */
describe("runBoot against the shared verdict cases", () => {
  for (const testCase of BOOT_VERDICT_CASES) {
    it(`${testCase.title}`, async () => {
      const { file, options } = await fakeQemuSite([
        { write: testCase.serial },
        { exit: testCase.status },
      ]);
      const expectPath = await file("boot.expect", testCase.expect);
      const run = await runBoot(options({ expect: expectPath }));
      const failure = verdictFailure(testCase, expectPath);
      if (failure === null) {
        expect(run.ok, testCase.title).toBe(true);
        expect(run.text, testCase.title).toMatch(/^boot ok: /u);
        return;
      }
      expect(run.ok, testCase.title).toBe(false);
      const last = run.text.split("\n").at(-1) ?? "";
      expect(
        last.startsWith(`FAIL boot kernel: ${failure}`),
        `${testCase.title}: ${last}`,
      ).toBe(true);
    });
  }
});
