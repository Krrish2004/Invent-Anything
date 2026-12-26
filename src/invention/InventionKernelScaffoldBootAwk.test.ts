import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { BOOT_CONTROLLED_OPTIONS } from "../domain/invention/inventionBootArgs.js";
import { BOOT_ARGS_CASES } from "../../tests/fixtures/inventionBootArgsCases.js";
import {
  BOOT_VERDICT_CASES,
  verdictFailure,
} from "../../tests/fixtures/inventionBootVerdictCases.js";
import {
  awkProgram,
  haveAwk,
  makeVariable,
  runAwk,
} from "../../tests/fixtures/inventionKernelMakefileAwk.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_SCAFFOLD_FILES } from "./InventionKernelScaffold.js";

/** The Makefile text of the kernel scaffold. */
const makefileText = (): string => {
  const found = KERNEL_SCAFFOLD_FILES.find(([path]) => path === "Makefile");
  if (found === undefined) throw new Error("no Makefile in the scaffold");
  return found[1];
};

const makefile = makefileText();
/** The three awk programs of the Makefile, as make hands them to the shell. */
const checkOrder = awkProgram(makefile, "CHECK_ORDER");
const frameAsked = awkProgram(makefile, "FRAME_ASKED");
const qemuArgs = awkProgram(makefile, "QEMU_ARGS");
const controlled = makeVariable(makefile, "BOOT_CONTROLLED");

/** What an awk program prints: one line per entry, the last one ended with a newline. */
const printed = (lines: readonly string[]): string =>
  lines.length === 0 ? "" : `${lines.join("\n")}\n`;

describe.skipIf(!haveAwk)(
  "kernel boot rules awk programs against the shared tables (skipped without awk on PATH)",
  () => {
    it("gives CHECK_ORDER the verdict of the expect rule of every case it decides", async () => {
      const folder = await createTestTempDirectory("rea-boot-verdict-awk-");
      const expectPath = join(folder, "expect");
      const serialPath = join(folder, "serial");
      for (const testCase of BOOT_VERDICT_CASES) {
        if (testCase.status !== 1 || testCase.frame !== undefined) continue;
        await writeFile(expectPath, testCase.expect);
        await writeFile(serialPath, testCase.serial);
        const run = runAwk(checkOrder, [expectPath, serialPath]);
        const expected = verdictFailure(testCase, expectPath);
        if (expected === null) {
          expect(run.stdout, testCase.title).toBe("");
          expect(run.status, testCase.title).toBe(0);
        } else {
          expect(run.stdout, testCase.title).toBe(printed([expected]));
          expect(run.status, testCase.title).toBe(1);
        }
      }
    });

    it("finds the frame of every verdict case that has one, and only those", async () => {
      const folder = await createTestTempDirectory("rea-boot-frame-awk-");
      const serialPath = join(folder, "serial");
      for (const testCase of BOOT_VERDICT_CASES) {
        await writeFile(serialPath, testCase.serial);
        const run = runAwk(frameAsked, [serialPath]);
        expect(run.status, run.stderr).toBe(0);
        const name = testCase.frame;
        expect(run.stdout, testCase.title).toBe(
          name === undefined ? "" : `frame ${name}\n`,
        );
      }
    });

    it("accepts the arguments of every argument case, or refuses exactly its lines", async () => {
      const folder = await createTestTempDirectory("rea-boot-args-awk-");
      const file = join(folder, "q");
      for (const testCase of BOOT_ARGS_CASES) {
        await writeFile(file, testCase.text);
        const run = runAwk(qemuArgs, [file], { controlled });
        if (testCase.args === null) {
          expect(run.status, testCase.title).toBe(1);
          expect(run.stdout, testCase.title).toBe(
            printed(testCase.refused.map((line: string) => `${file}: ${line}`)),
          );
        } else {
          expect(run.status, run.stderr).toBe(0);
          expect(run.stdout, testCase.title).toBe(printed(testCase.args));
        }
      }
    });

    it("holds the same controlled names as the boot harness", () => {
      expect(controlled.split(" ")).toEqual(BOOT_CONTROLLED_OPTIONS);
    });
  },
);
