import { describe, expect, it } from "vitest";
import { strengthenBrief } from "./inventionStrengthenBrief.js";

const node = { node_id: "1.1", title: "Clamp", files: ["src/clamp.ts"] };

describe("strengthenBrief", () => {
  it("returns null when the score reaches the minimum", () => {
    const run = { mutants: 5, killed: 3, survivors: [] };
    expect(strengthenBrief(node, run, 0.6)).toBeNull();
  });

  it("returns null when no mutants were generated", () => {
    expect(
      strengthenBrief(node, { mutants: 0, killed: 0, survivors: [] }, 0.6),
    ).toBeNull();
  });

  it("renders the exact Markdown for a small case", () => {
    const run = {
      mutants: 4,
      killed: 2,
      survivors: [
        {
          file: "src/clamp.ts",
          line: 7,
          operator: "n->n+1",
          source: "if (value > 10) return 10;",
        },
        { file: "src/clamp.ts", line: 12, operator: "&&->||" },
      ],
    };
    expect(strengthenBrief(node, run, 0.75)).toBe(
      [
        "# Strengthen the tests of node 1.1 Clamp",
        "",
        "Mutation score 2/4 (0.50); the minimum is 0.75. Files: src/clamp.ts.",
        "",
        "These edits to the code were not caught by any test. Add a test that fails for each one:",
        "",
        "- `src/clamp.ts:7` changes `n->n+1` in `if (value > 10) return 10;`. Test the exact boundary: accept N and refuse N+1.",
        "- `src/clamp.ts:12` changes `&&->||`. Use an input where one operand is true and the other false.",
        "",
        "Write the new tests in `src/clamp.test.ts`. A new test file there joins this leaf on the next reverify_invention.",
        "",
      ].join("\n"),
    );
  });

  it("gives a hint for each operator family", () => {
    const hint = (operator: string): string => {
      const text = strengthenBrief(
        node,
        {
          mutants: 1,
          killed: 0,
          survivors: [{ file: "a.ts", line: 1, operator }],
        },
        1,
      );
      return text?.split("\n").find((l) => l.startsWith("- ")) ?? "";
    };
    expect(hint("||->&&")).toContain("one operand is true and the other false");
    expect(hint("<->>=")).toContain("both sides of the comparison");
    expect(hint("===->!==")).toContain("both sides of the comparison");
    expect(hint("true->false")).toContain("what the flag controls");
    expect(hint("False->True")).toContain("what the flag controls");
    expect(hint("weird")).toContain("Add a test that distinguishes");
  });

  it("uses the node's files only when listed and omits an empty list", () => {
    const text = strengthenBrief(
      { ...node, files: [] },
      { mutants: 2, killed: 0, survivors: [] },
      1,
    );
    expect(text).toContain("Mutation score 0/2 (0.00); the minimum is 1.00.");
    expect(text).not.toContain("Files:");
  });

  it("names one colocated test path per file with survivors, by the file's language", () => {
    const survivor = (file: string) => ({ file, line: 1, operator: "x" });
    const text = strengthenBrief(
      node,
      {
        mutants: 4,
        killed: 0,
        survivors: [
          survivor("src/a/x.ts"),
          survivor("src/a/x.ts"),
          survivor("lib/y.mjs"),
          survivor("pkg/z.py"),
          survivor("pkg/w.rs"),
        ],
      },
      1,
    );
    expect(text).toContain(
      "Write the new tests in `src/a/x.test.ts`, `lib/y.test.mjs`, `pkg/test_z.py`. A new test file there joins this leaf on the next reverify_invention.",
    );
  });

  it("names no path when no survivor file has a test convention", () => {
    const text = strengthenBrief(
      node,
      {
        mutants: 1,
        killed: 0,
        survivors: [{ file: "a.test.ts", line: 1, operator: "x" }],
      },
      1,
    );
    expect(text).not.toContain("Write the new tests in");
  });

  it("suggests the recorded test's folder when no test sits beside the source", () => {
    const text = strengthenBrief(
      {
        node_id: "1.2",
        title: "Diff",
        files: ["src/cli/inventionDiffRunner.ts"],
        test_files: ["tests/boundary/cli/inventionDiff.test.ts"],
      },
      {
        mutants: 1,
        killed: 0,
        survivors: [
          { file: "src/cli/inventionDiffRunner.ts", line: 1, operator: "x" },
        ],
      },
      1,
    );
    expect(text).toContain("`tests/boundary/cli/inventionDiffRunner.test.ts`");
    expect(text).not.toContain("src/cli/inventionDiffRunner.test.ts");
    expect(text).not.toContain("joins this leaf");
  });

  it("keeps the colocated path when a known test sits beside the source", () => {
    const run = {
      mutants: 1,
      killed: 0,
      survivors: [{ file: "src/a/x.ts", line: 1, operator: "x" }],
    };
    const base = { node_id: "1", title: "X", files: ["src/a/x.ts"] };
    const recorded = strengthenBrief(
      { ...base, test_files: ["src/a/y.test.ts"] },
      run,
      1,
    );
    const workspace = strengthenBrief(
      {
        ...base,
        test_files: ["tests/x.test.ts"],
        workspace_tests: ["src/a/other.test.ts"],
      },
      run,
      1,
    );
    expect(recorded).toContain("`src/a/x.test.ts`");
    expect(workspace).toContain("`src/a/x.test.ts`");
  });
});

describe("strengthenBrief placement in C and kernel workspaces", () => {
  /** The placement line for one survivor in each of `files`, for a leaf with these recorded tests. */
  const placementOf = (files: string[], test_files: string[]): string => {
    const leaf = { node_id: "1.2", title: "Leaf", files, test_files };
    const survivors = files.map((file) => ({ file, line: 1, operator: "x" }));
    const run = { mutants: files.length, killed: 0, survivors };
    const text = strengthenBrief(leaf, run, 1);
    return text?.split("\n").find((l) => l.startsWith("Write ")) ?? "";
  };
  const placement = (file: string, test_files: string[]): string =>
    placementOf([file], test_files);

  it("keeps the host test path of a C source, in tests/", () => {
    expect(placement("src/fmt.c", ["tests/test_fmt.c"])).toBe(
      "Write the new tests in `tests/test_fmt.c`. A new test file there joins this leaf on the next reverify_invention.",
    );
  });

  it("names the expect file with the boot test of an arch source", () => {
    const tests = ["tests/boot_serial.c", "tests/boot_serial.expect"];
    expect(placement("arch/serial.c", tests)).toBe(
      "Write the new tests in `tests/boot_serial.c` (with its expected serial lines in `tests/boot_serial.expect`). A new test file there joins this leaf on the next reverify_invention.",
    );
    expect(placement("arch/serial.h", [])).toContain(
      "`tests/boot_serial.c` (with its expected serial lines in `tests/boot_serial.expect`)",
    );
  });

  it("says what to add to the real kernel's expect file and what checks it", () => {
    const line =
      "Write the new tests in `tests/boot_kernel.expect` (the real kernel's expected serial lines: add a line that only the correct code prints; plain `make boot` checks it).";
    expect(placement("src/kmain.c", ["tests/boot_kernel.expect"])).toBe(line);
    expect(placement("src/kmain.c", [])).toBe(line);
  });

  it("closes with the sentence of the other tests beside the kernel's expect file", () => {
    expect(placementOf(["arch/serial.c", "src/kmain.c"], [])).toBe(
      "Write the new tests in `tests/boot_serial.c` (with its expected serial lines in `tests/boot_serial.expect`), `tests/boot_kernel.expect` (the real kernel's expected serial lines: add a line that only the correct code prints; plain `make boot` checks it). A new test file there joins this leaf on the next reverify_invention.",
    );
    const recorded = ["tests/boundary/run.test.ts"];
    expect(placementOf(["src/cli/run.ts", "src/kmain.c"], recorded)).toBe(
      "Write the new tests in `tests/boundary/run.test.ts`, `tests/boot_kernel.expect` (the real kernel's expected serial lines: add a line that only the correct code prints; plain `make boot` checks it). The test runner discovers tests there.",
    );
  });

  it("names no boot test for the reserved stem", () => {
    expect(placement("arch/kernel.c", [])).toBe("");
  });
});
