import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CASE_B,
  MARKED_SUBJECT,
  THREE_CASES,
  goldenPlan,
  suiteFolder,
  suiteIn,
} from "./inventionDiffSuiteWorkspace.js";

/** The suite runner with the two files that describe a suite: the expected-failures list and the manifest. */

const LIST = "known.txt";
const listed = goldenPlan({ expectedFailures: LIST });
/** The three cases with a wrong expected file for the second one, so that case fails. */
const B_FAILS = { ...THREE_CASES, "corpus/b.src.expected": "CASE X\n" };

describe("runSuite with an expected-failures list", () => {
  it("passes when the one failing case is listed, and counts it", async () => {
    const list = `# what the goal leaves out\n${CASE_B}: not done yet\n`;
    const dir = await suiteFolder({ ...B_FAILS, [LIST]: list });
    expect(await suiteIn(dir, listed, "corpus/*")).toEqual({
      text: "2 of 3 cases match, 1 expected failure",
      ok: true,
    });
  });

  it("fails a listed case that matches as an unexpected pass", async () => {
    const list = `${CASE_B}: fixed since\n`;
    const dir = await suiteFolder({ ...THREE_CASES, [LIST]: list });
    expect(await suiteIn(dir, listed, "corpus/*")).toEqual({
      text: [
        `UNEXPECTED PASS ${CASE_B}: ${LIST} line 1 expects it to fail (fixed since), but it matches; remove that line`,
        "3 of 3 cases match",
      ].join("\n"),
      ok: false,
    });
  });

  it("fails a listed path that is no case as a stale line", async () => {
    const gone = join("corpus", "gone.src");
    const list = `\n${gone}: removed\n`;
    const dir = await suiteFolder({ ...THREE_CASES, [LIST]: list });
    expect(await suiteIn(dir, listed, "corpus/*")).toEqual({
      text: [
        `STALE ${gone}: ${LIST} line 2 names no case of the corpus`,
        "3 of 3 cases match",
      ].join("\n"),
      ok: false,
    });
  });

  it("names a bad line of the list by its number and runs no case", async () => {
    const list = `# known\n\n${CASE_B} has no reason\n`;
    const dir = await suiteFolder({ ...THREE_CASES, [LIST]: list });
    const plan = { ...listed, subject: MARKED_SUBJECT };
    expect(await suiteIn(dir, plan, "corpus/*")).toEqual({
      text: `${LIST}: line 3 must be <path>: <reason>`,
      ok: false,
    });
    expect(existsSync(join(dir, "ran"))).toBe(false);
  });

  it("fails when the list cannot be read", async () => {
    const dir = await suiteFolder(THREE_CASES);
    expect(await suiteIn(dir, listed, "corpus/*")).toEqual({
      text: `cannot read the expected-failures list ${LIST}`,
      ok: false,
    });
  });

  it("takes a list that the glob matches for no case", async () => {
    const inside = join("corpus", LIST);
    const list = `${CASE_B}: not done yet\n`;
    const dir = await suiteFolder({ ...B_FAILS, [inside]: list });
    const plan = goldenPlan({ expectedFailures: inside });
    expect(await suiteIn(dir, plan, "corpus/*")).toEqual({
      text: "2 of 3 cases match, 1 expected failure",
      ok: true,
    });
  });
});

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** The files in a folder `suite` with its manifest, which lists every one of them as sha256sum does. */
const pinned = (files: Record<string, string>): Record<string, string> => {
  const suite: Record<string, string> = {};
  const sums: string[] = [];
  for (const [name, text] of Object.entries(files)) {
    suite[`suite/${name}`] = text;
    sums.push(`${sha256(text)}  ${name}`);
  }
  return { ...suite, "suite/SHA256SUMS": `${sums.join("\n")}\n` };
};

/** Two cases with their golden files; the second one has an exit code file. */
const SUITE = {
  "a.src": "case a\n",
  "a.src.expected": "CASE A\n",
  "b.src": "case b\n",
  "b.src.exit": "0\n",
  "b.src.expected": "CASE B\n",
};
const MANIFEST = join("suite", "SHA256SUMS");
/** The subject writes the file `ran`, so each case shows whether a case ran. */
const pinnedPlan = goldenPlan({
  manifest: MANIFEST,
  subject: MARKED_SUBJECT,
});

describe("runSuite with a manifest", () => {
  it("runs the cases of a suite that matches its manifest, which is no case itself", async () => {
    const dir = await suiteFolder(pinned(SUITE));
    expect(await suiteIn(dir, pinnedPlan, "suite/*")).toEqual({
      text: "2 of 2 cases match",
      ok: true,
    });
    expect(existsSync(join(dir, "ran"))).toBe(true);
  });

  it("runs no case when an expected file was edited", async () => {
    const edited = { ...pinned(SUITE), "suite/a.src.expected": "CASE B\n" };
    const dir = await suiteFolder(edited);
    expect(await suiteIn(dir, pinnedPlan, "suite/*")).toEqual({
      text: [
        `FAILED manifest ${MANIFEST}: a.src.expected does not match its sha256`,
        `1 problem with the manifest ${MANIFEST}; no case was run`,
      ].join("\n"),
      ok: false,
    });
    expect(existsSync(join(dir, "ran"))).toBe(false);
  });

  it("runs no case when the manifest does not list a case, an expected file or an exit code file of the run", async () => {
    const dir = await suiteFolder({
      ...pinned(SUITE),
      "suite/a.src.exit": "0\n",
      "suite/c.src": "case c\n",
      "suite/c.src.expected": "CASE C\n",
    });
    expect(await suiteIn(dir, pinnedPlan, "suite/*")).toEqual({
      text: [
        `FAILED manifest ${MANIFEST}: c.src is not listed`,
        `FAILED manifest ${MANIFEST}: a.src.exit is not listed`,
        `FAILED manifest ${MANIFEST}: c.src.expected is not listed`,
        `3 problems with the manifest ${MANIFEST}; no case was run`,
      ].join("\n"),
      ok: false,
    });
    expect(existsSync(join(dir, "ran"))).toBe(false);
  });
});
