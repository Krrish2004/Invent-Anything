import { createHash } from "node:crypto";
import { mkdir, rm, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { checkDiffManifest } from "../../../src/cli/inventionDiffManifestFiles.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** A small golden suite: the content of each file, by its path under the suite folder. */
const SUITE: Readonly<Record<string, string>> = {
  "tests/a.src": "print 1\n",
  "tests/a.src.expected": "1\n",
  "tests/b.src": "exit 3\n",
  "tests/b.src.expected": "",
  "tests/b.src.exit": "3\n",
};

/** The manifest and the used files as the runner names them: relative to the current directory. */
const MANIFEST = "suite/SHA256SUMS";
const USED = Object.keys(SUITE).map((path) => `suite/${path}`);

/** The lines sha256sum prints for the files when it runs inside the suite folder. */
const sumsOf = (files: Readonly<Record<string, string>>): string =>
  Object.entries(files)
    .map(([path, text]) => `${sha256(text)}  ./${path}\n`)
    .join("");

/** Write the suite, with its manifest in the suite folder, under a new folder; that folder is returned. */
const writeSuite = async (): Promise<string> => {
  const dir = await createTestTempDirectory("rea-diff-manifest-");
  await mkdir(join(dir, "suite", "tests"), { recursive: true });
  for (const [path, text] of Object.entries(SUITE))
    await writeFile(join(dir, "suite", path), text);
  await writeFile(join(dir, MANIFEST), sumsOf(SUITE));
  return dir;
};

/** Run the check with `dir` as the current directory, as the runner does. */
const checkIn = async (
  dir: string,
  used: readonly string[] = USED,
  manifest = MANIFEST,
): Promise<string | null> => {
  const before = process.cwd();
  process.chdir(dir);
  try {
    return await checkDiffManifest(manifest, used);
  } finally {
    process.chdir(before);
  }
};

/** The text of a failed check with one problem. */
const report = (problem: string, manifest = MANIFEST): string =>
  [
    `FAILED manifest ${manifest}: ${problem}`,
    `1 problem with the manifest ${manifest}; no case was run`,
  ].join("\n");

describe("checkDiffManifest on a suite", () => {
  it("gives null for a suite that matches its manifest", async () => {
    const dir = await writeSuite();
    expect(await checkIn(dir)).toBeNull();
    expect(await checkIn(dir, [])).toBeNull();
  });

  it("names an edited expected file", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, "suite", "tests", "a.src.expected"), "2\n");
    expect(await checkIn(dir)).toBe(
      report("tests/a.src.expected does not match its sha256"),
    );
  });

  it("names a listed file that was removed, though the run no longer uses it", async () => {
    const dir = await writeSuite();
    await rm(join(dir, "suite", "tests", "b.src.exit"));
    const used = USED.filter((path) => !path.endsWith(".exit"));
    expect(await checkIn(dir, used)).toBe(
      report("tests/b.src.exit is listed but missing"),
    );
  });

  it("names a used file that the manifest does not list", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, "suite", "tests", "c.src"), "print 3\n");
    expect(await checkIn(dir, [...USED, "suite/tests/c.src"])).toBe(
      report("tests/c.src is not listed"),
    );
  });

  it("names a used file outside the manifest's folder, even one with a listed name", async () => {
    const dir = await writeSuite();
    await mkdir(join(dir, "tests"));
    await writeFile(join(dir, "tests", "a.src"), "print 1\n");
    expect(await checkIn(dir, [...USED, "tests/a.src"])).toBe(
      report("tests/a.src is outside the manifest's folder"),
    );
  });

  it("takes a file whose name starts with two dots as inside the folder", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, "suite", "..notes"), "n\n");
    const sums = `${sumsOf(SUITE)}${sha256("n\n")}  ..notes\n`;
    await writeFile(join(dir, MANIFEST), sums);
    expect(await checkIn(dir, [...USED, "suite/..notes"])).toBeNull();
  });

  it("takes a manifest in the current directory", async () => {
    const dir = await writeSuite();
    const suite = join(dir, "suite");
    expect(await checkIn(suite, Object.keys(SUITE), "SHA256SUMS")).toBeNull();
    expect(await checkIn(suite, ["../extra.src"], "SHA256SUMS")).toBe(
      report("../extra.src is outside the manifest's folder", "SHA256SUMS"),
    );
  });

  it("hashes a listed file larger than one read of the stream", async () => {
    const dir = await writeSuite();
    // 256 KiB: four reads of 64 KiB each.
    const big = "0123456789abcdef".repeat(16 * 1024);
    await writeFile(join(dir, "suite", "tests", "big.src"), big);
    const sums = `${sumsOf(SUITE)}${sha256(big)}  tests/big.src\n`;
    await writeFile(join(dir, MANIFEST), sums);
    expect(await checkIn(dir, [...USED, "suite/tests/big.src"])).toBeNull();
  });

  it("takes a listed file in a sub-folder that has the manifest's name", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, "suite", "tests", "SHA256SUMS"), "x\n");
    const sums = `${sumsOf(SUITE)}${sha256("x\n")}  tests/SHA256SUMS\n`;
    await writeFile(join(dir, MANIFEST), sums);
    expect(await checkIn(dir)).toBeNull();
  });

  it("takes a listed folder as missing", async () => {
    const dir = await writeSuite();
    const sums = `${sumsOf(SUITE)}${sha256("")}  tests\n`;
    await writeFile(join(dir, MANIFEST), sums);
    expect(await checkIn(dir)).toBe(report("tests is listed but missing"));
  });

  it("lists the listed files first, then the files not listed, then those outside", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, "suite", "tests", "b.src"), "exit 4\n");
    await rm(join(dir, "suite", "tests", "a.src"));
    await writeFile(join(dir, "suite", "tests", "c.src"), "print 3\n");
    await writeFile(join(dir, "extra.src"), "print 4\n");
    const used = ["extra.src", "suite/tests/c.src", ...USED];
    expect(await checkIn(dir, used)).toBe(
      [
        `FAILED manifest ${MANIFEST}: tests/a.src is listed but missing`,
        `FAILED manifest ${MANIFEST}: tests/b.src does not match its sha256`,
        `FAILED manifest ${MANIFEST}: tests/c.src is not listed`,
        `FAILED manifest ${MANIFEST}: extra.src is outside the manifest's folder`,
        `4 problems with the manifest ${MANIFEST}; no case was run`,
      ].join("\n"),
    );
  });
});

describe("checkDiffManifest on a manifest it cannot use", () => {
  it("reports a missing manifest as one problem", async () => {
    const dir = await writeSuite();
    expect(await checkIn(dir, USED, "suite/NONE")).toBe(
      report("cannot be read", "suite/NONE"),
    );
  });

  it("reports a manifest that is a folder as one that cannot be read", async () => {
    const dir = await writeSuite();
    expect(await checkIn(dir, USED, "suite/tests")).toBe(
      report("cannot be read", "suite/tests"),
    );
  });

  it("refuses a manifest larger than 16 MiB without reading it", async () => {
    const dir = await writeSuite();
    // A file with a hole: it has the size and takes no room on the disk.
    await writeFile(join(dir, "suite", "BIG"), "");
    await truncate(join(dir, "suite", "BIG"), 16 * 1024 * 1024 + 1);
    expect(await checkIn(dir, USED, "suite/BIG")).toBe(
      report("is larger than 16777216 bytes", "suite/BIG"),
    );
  });

  it("reports the first bad line of the manifest by its number", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, MANIFEST), `${sumsOf(SUITE)}tests/a.src\n`);
    expect(await checkIn(dir)).toBe(
      report("line 6 is not a sha256 sum, two spaces and a path"),
    );
  });

  it("refuses a manifest that lists itself", async () => {
    const dir = await writeSuite();
    // The line a manifest gets when it is made over its own folder a second time.
    const sums = `${sumsOf(SUITE)}${sha256("")}  ./SHA256SUMS\n`;
    await writeFile(join(dir, MANIFEST), sums);
    expect(await checkIn(dir)).toBe(
      report("lists itself as SHA256SUMS; make it again without that line"),
    );
  });

  it("refuses a manifest that lists a file outside its folder, even an unchanged one", async () => {
    const dir = await writeSuite();
    await writeFile(join(dir, "extra.src"), "print 4\n");
    const sums = `${sumsOf(SUITE)}${sha256("print 4\n")}  ../extra.src\n`;
    await writeFile(join(dir, MANIFEST), sums);
    expect(await checkIn(dir)).toBe(
      report("line 6 names a path outside the manifest's folder"),
    );
  });
});
