import { describe, expect, it } from "vitest";

import { formatManifestProblems } from "./inventionDiffManifest.js";
import { failureLines } from "./inventionFailureLines.js";

const MANIFEST = "suite/SHA256SUMS";

describe("formatManifestProblems", () => {
  it("prints one problem and says that no case was run", () => {
    const text = formatManifestProblems(
      ["tests/a.c does not match its sha256"],
      MANIFEST,
    );
    expect(text).toBe(
      [
        "FAILED manifest suite/SHA256SUMS: tests/a.c does not match its sha256",
        "1 problem with the manifest suite/SHA256SUMS; no case was run",
      ].join("\n"),
    );
  });

  it("prints the first five of seven problems and counts them all", () => {
    const problems = Array.from(
      { length: 7 },
      (_, index) => `f${index}.c is not listed`,
    );
    expect(formatManifestProblems(problems, MANIFEST)).toBe(
      [
        "FAILED manifest suite/SHA256SUMS: f0.c is not listed",
        "FAILED manifest suite/SHA256SUMS: f1.c is not listed",
        "FAILED manifest suite/SHA256SUMS: f2.c is not listed",
        "FAILED manifest suite/SHA256SUMS: f3.c is not listed",
        "FAILED manifest suite/SHA256SUMS: f4.c is not listed",
        "7 problems with the manifest suite/SHA256SUMS; no case was run",
      ].join("\n"),
    );
  });

  it("prints a problem of the manifest itself the same way", () => {
    expect(formatManifestProblems(["cannot be read"], "SHA256SUMS")).toBe(
      [
        "FAILED manifest SHA256SUMS: cannot be read",
        "1 problem with the manifest SHA256SUMS; no case was run",
      ].join("\n"),
    );
  });

  it("starts each problem line the way IA quotes a failing test", () => {
    const text = formatManifestProblems(
      ["a.c is listed but missing", "b.c is not listed"],
      MANIFEST,
    );
    expect(failureLines(text)).toBe(
      [
        "FAILED manifest suite/SHA256SUMS: a.c is listed but missing",
        "FAILED manifest suite/SHA256SUMS: b.c is not listed",
      ].join("\n"),
    );
  });
});
