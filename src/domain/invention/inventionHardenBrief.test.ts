import { describe, expect, it } from "vitest";
import { hardenBrief, strengthenBriefNodeId } from "./inventionHardenBrief.js";
import { strengthenBrief } from "./inventionStrengthenBrief.js";

/** A real strengthen brief with one surviving mutant in each of the files. */
const strengthen = (node_id = "1.2.1", files = ["src/clamp.ts"]): string => {
  const brief = strengthenBrief(
    { node_id, title: "Clamp", files },
    {
      mutants: 4,
      killed: 1,
      survivors: files.map((file) => ({ file, line: 7, operator: "n->n+1" })),
    },
    0.6,
  );
  if (brief === null) throw new Error("expected a strengthen brief");
  return brief;
};

const NO_RECORDED_TEST =
  "- You may add tests only to the new test files named above, and you may write the expect file named beside a boot test.";

const headed = (rest: string): string | undefined =>
  strengthenBriefNodeId(`# Strengthen the tests of node ${rest}`);

const leaf = {
  files: ["src/clamp.ts", "src/range.ts"],
  testFiles: ["src/clamp.test.ts", "tests/clamp.spec.ts"],
  testCommand: ["npx", "vitest", "run", "src/clamp.test.ts"],
};

describe("strengthenBriefNodeId", () => {
  it("reads the node id from a real strengthen brief", () => {
    expect(strengthenBriefNodeId(strengthen("1.2.1"))).toBe("1.2.1");
    expect(strengthenBriefNodeId(strengthen("1"))).toBe("1");
  });

  it("reads the ids 1 and 1.2.1 whatever the title is", () => {
    expect(headed("1 Root")).toBe("1");
    expect(headed("1.2.1 Leaf")).toBe("1.2.1");
    expect(headed("1.2 1.1 parsers")).toBe("1.2");
    expect(headed("1.1 .2 dotted")).toBe("1.1");
    expect(headed("1")).toBe("1");
  });

  it("is undefined for other text", () => {
    expect(strengthenBriefNodeId("")).toBeUndefined();
    expect(strengthenBriefNodeId("# Brief")).toBeUndefined();
    expect(
      strengthenBriefNodeId("## Strengthen the tests of node 1 Root"),
    ).toBeUndefined();
    expect(
      strengthenBriefNodeId("Intro\n# Strengthen the tests of node 1 Root"),
    ).toBeUndefined();
    expect(headed("")).toBeUndefined();
    expect(headed("2 Root")).toBeUndefined();
    expect(headed("1.3 Root")).toBeUndefined();
    expect(headed("1.1x")).toBeUndefined();
  });
});

describe("hardenBrief", () => {
  it("keeps the strengthen text first", () => {
    const brief = strengthen();
    const text = hardenBrief(brief, leaf);
    expect(text.startsWith(brief)).toBe(true);
    expect(text).toContain("\n\n## Rules for this task\n\n- ");
    expect(text.indexOf("## Rules for this task")).toBeGreaterThan(
      text.indexOf("`src/clamp.ts:7` changes `n->n+1`"),
    );
  });

  it("renders the exact rules for a small case", () => {
    expect(hardenBrief(strengthen(), leaf)).toBe(
      [
        strengthen().trimEnd(),
        "",
        "## Rules for this task",
        "",
        "- This brief asks for tests only: write no implementation. The implementation files already exist and pass their tests.",
        "- You may add tests to, or change, only these test files: `src/clamp.test.ts`, `tests/clamp.spec.ts`. Where the text above names another test file, use these instead.",
        "- Do not change these source files: `src/clamp.ts`, `src/range.ts`. IA restores any you change.",
        "- Do not create other files. IA leaves unattributed files in place and stops work on this leaf.",
        "- Run the tests if you can: `npx vitest run src/clamp.test.ts`.",
        "- Do not call any IA tool.",
        "- If an edit listed above cannot change behaviour (an equivalent mutant), write no test for it and name its file and line in your final message.",
      ].join("\n"),
    );
  });

  it("points at every test file named above when the leaf records no test", () => {
    const brief = strengthen("1.1", ["src/clamp.ts", "src/range.ts"]);
    const text = hardenBrief(brief, { ...leaf, testFiles: [] });
    expect(text).toContain(
      "Write the new tests in `src/clamp.test.ts`, `src/range.test.ts`.",
    );
    expect(text).toContain(`\n${NO_RECORDED_TEST}\n`);
    expect(text).not.toContain("only these test files");
    expect(text).toContain("IA leaves unattributed files in place");
  });

  it("allows the expect file the strengthen text names beside a boot test", () => {
    const text = hardenBrief(strengthen("1.2", ["arch/gdt.c"]), {
      files: ["arch/gdt.c"],
      testFiles: [],
      testCommand: ["make", "boot", "TEST=gdt"],
    });
    expect(text).toContain(
      "`tests/boot_gdt.c` (with its expected serial lines in `tests/boot_gdt.expect`)",
    );
    expect(text).toContain(`\n${NO_RECORDED_TEST}\n`);
    expect(text).toContain("`make boot TEST=gdt`");
  });

  it("still gives every rule for a leaf without files or a command", () => {
    const text = hardenBrief(strengthen(), {
      files: [],
      testFiles: [],
      testCommand: [],
    });
    expect(text).toContain("- Do not change any source file.\n");
    expect(text).toContain("- Run the tests if you can.\n");
    // One survivor bullet of the strengthen text, then the seven rules.
    const bullets = text.split("\n").filter((line) => line.startsWith("- "));
    expect(bullets).toHaveLength(8);
  });

  it("quotes a command word a shell would split", () => {
    const text = hardenBrief(strengthen(), {
      ...leaf,
      testCommand: ["sh", "-c", "make boot TEST=a && make boot TEST=b"],
    });
    expect(text).toContain(
      "- Run the tests if you can: `sh -c 'make boot TEST=a && make boot TEST=b'`.",
    );
    const odd = { ...leaf, testCommand: ["echo", "it's", ""] };
    expect(hardenBrief(strengthen(), odd)).toContain("`echo 'it'\\''s' ''`");
  });

  it("lists at most 50 paths and counts the rest", () => {
    const tests = Array.from({ length: 53 }, (_, i) => `tests/t${i}.test.ts`);
    const text = hardenBrief(strengthen(), { ...leaf, testFiles: tests });
    expect(text).toContain("`tests/t49.test.ts` and 3 more. Where");
    expect(text).not.toContain("tests/t50.test.ts");
    expect(
      hardenBrief(strengthen(), { ...leaf, testFiles: tests.slice(0, 50) }),
    ).not.toContain(" more");
  });
});
