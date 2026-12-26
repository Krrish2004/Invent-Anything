import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { attributeStage } from "../../../src/cli/inventionDiffStageRuns.js";

const node = process.execPath;
const INPUT = "let x = 1 in x\n";
const MATCHING = { code: 0, stdout: INPUT, timedOut: false };
const LOWER_DIFFERS =
  "  first failing stage: lower (first difference at line 1)";
/** Far above a 200 ms time limit even on a busy machine, and below 10 s, the limit of the other cases and the default of `invention-diff`. */
const SOON_MS = 5000;

/** Stage programs. The first three read the file named last, the next two read stdin, the last never ends. */
const SCRIPTS = {
  "same.mjs":
    'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(process.argv.at(-1), "utf8"));',
  "upper.mjs":
    'import { readFileSync } from "node:fs"; process.stdout.write(readFileSync(process.argv.at(-1), "utf8").toUpperCase());',
  "marked.mjs":
    'import { readFileSync, writeFileSync } from "node:fs"; writeFileSync(process.argv[2], "ran"); process.stdout.write(readFileSync(process.argv.at(-1), "utf8"));',
  "cat.mjs":
    'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)); process.stdin.on("end", () => process.stdout.write(`${process.argv.length}:${text}`));',
  "shout.mjs":
    'let text = ""; process.stdin.on("data", (chunk) => (text += chunk)); process.stdin.on("end", () => process.stdout.write(`${process.argv.length}:${text.toUpperCase()}`));',
  "slow.mjs": "setTimeout(() => {}, 60000);",
};

/** A folder with the stage programs and one input; `marker` is the file `marked.mjs` writes when it runs. */
const workspace = async () => {
  const dir = await createTestTempDirectory("rea-diff-stages-");
  for (const [name, body] of Object.entries(SCRIPTS))
    await writeFile(join(dir, name), body);
  const file = join(dir, "case.tiny");
  await writeFile(file, INPUT);
  const stage = (name: string, script: string, ...words: string[]) => ({
    name,
    argv: [node, join(dir, script), ...words],
  });
  return { dir, file, marker: join(dir, "emit-ran"), stage };
};

describe("attributeStage", () => {
  it("names the second of three stages when it upper-cases its output, and does not run the third", async () => {
    const { file, marker, stage } = await workspace();
    const stages = [
      stage("parse", "same.mjs"),
      stage("lower", "upper.mjs"),
      stage("emit", "marked.mjs", marker),
    ];
    const run = { file, stdin: false, timeoutMs: 10_000 };
    expect(await attributeStage(stages, run, MATCHING)).toBe(LOWER_DIFFERS);
    expect(existsSync(marker)).toBe(false);
  });

  it("says the fault is after the last stage when all three match", async () => {
    const { file, marker, stage } = await workspace();
    const stages = [
      stage("parse", "same.mjs"),
      stage("lower", "same.mjs"),
      stage("emit", "marked.mjs", marker),
    ];
    const run = { file, stdin: false, timeoutMs: 10_000 };
    const line = await attributeStage(stages, run, MATCHING);
    expect(line).toBe("  every stage matches; the fault is after stage emit");
    expect(existsSync(marker)).toBe(true);
  });

  it("counts a stage that cannot be started as the failing one and does not reject", async () => {
    const { file, marker, stage } = await workspace();
    const stages = [
      { name: "parse", argv: ["/nonexistent/tiny-compiler"] },
      stage("emit", "marked.mjs", marker),
    ];
    const run = { file, stdin: false, timeoutMs: 10_000 };
    const line = await attributeStage(stages, run, MATCHING);
    expect(line).toContain(
      "  first failing stage: parse (cannot run: cannot spawn the subject /nonexistent/tiny-compiler",
    );
    expect(existsSync(marker)).toBe(false);
  });

  it("gives each stage the content on stdin and appends no path with stdin", async () => {
    const { file, stage } = await workspace();
    const stages = [stage("parse", "cat.mjs"), stage("lower", "shout.mjs")];
    const run = { file, stdin: true, timeoutMs: 10_000 };
    const reference = { ...MATCHING, stdout: `2:${INPUT}` };
    expect(await attributeStage(stages, run, reference)).toBe(LOWER_DIFFERS);
  });

  it("does not reject when the input cannot be read for stdin", async () => {
    const { dir, stage } = await workspace();
    const stages = [stage("parse", "cat.mjs")];
    const file = join(dir, "missing.tiny");
    const run = { file, stdin: true, timeoutMs: 10_000 };
    const line = await attributeStage(stages, run, MATCHING);
    expect(line).toContain("  first failing stage: parse (cannot run: ");
  });

  it("names a stage that runs past the time limit of the case", async () => {
    const { file, marker, stage } = await workspace();
    const stages = [
      stage("parse", "slow.mjs"),
      stage("emit", "marked.mjs", marker),
    ];
    const run = { file, stdin: false, timeoutMs: 200 };
    const started = Date.now();
    const line = await attributeStage(stages, run, MATCHING);
    expect(line).toBe("  first failing stage: parse (timed out)");
    // The stage sleeps for a minute: only the 200 ms limit of the case ends it this soon.
    expect(Date.now() - started).toBeLessThan(SOON_MS);
    expect(existsSync(marker)).toBe(false);
  });

  it("runs no stage when the reference run timed out", async () => {
    const { file, marker, stage } = await workspace();
    const stages = [stage("emit", "marked.mjs", marker)];
    const run = { file, stdin: false, timeoutMs: 10_000 };
    const reference = { code: null, stdout: "", timedOut: true };
    const line = await attributeStage(stages, run, reference);
    expect(line).toBe("  no stage was compared; the reference run timed out");
    expect(existsSync(marker)).toBe(false);
  });
});
