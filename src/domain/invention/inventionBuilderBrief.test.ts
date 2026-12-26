import { describe, expect, it } from "vitest";
import {
  colocatedTestName,
  expectedTestPath,
  inventionBuilderBrief,
  type BuilderBriefExtras,
} from "./inventionBuilderBrief.js";
import type {
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge: InventionKnowledge = {
  what_it_is: "a",
  what_it_does: "b",
  sources: [{ basis: "observed", reference: "r" }],
};
const node = (
  id: string,
  decision: InventionNode["decision"],
): InventionNode => ({
  node_id: id,
  title: `T${id}`,
  goal: `G${id}`,
  knowledge,
  decision,
  build: null,
});
const leaf = (extra: Record<string, unknown> = {}) =>
  ({
    kind: "buildable",
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files: ["src/a.ts", "src/b.ts"],
    ...extra,
  }) as InventionNode["decision"];

const ledgerOf = (nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
});
const brief = (ledger: InventionLedger, id: string) =>
  inventionBuilderBrief(ledger, inventionStatuses(ledger), id);

const base = ledgerOf([
  node("1", { kind: "split", glue: "PARENT GLUE" }),
  node("1.1", leaf()),
  node("1.2", leaf({ test_command: ["node", "--test", "x.test.js"] })),
]);

describe("inventionBuilderBrief", () => {
  it("names the files and the expected test, and never the submit tool", () => {
    const result = brief(base, "1.1");
    const text = result.ok ? result.value : "";
    expect(text).toContain("# Node 1.1: T1.1");
    expect(text).toContain("PARENT GLUE");
    expect(text).toContain("IA builds and submits this node for you.");
    expect(text).toContain("`src/a.ts`, `src/b.ts`");
    expect(text).toContain("`src/a.test.ts`");
    expect(text).toContain("IA expects the tests at that path only.");
    expect(text).toContain("Do not write the tests anywhere else");
    expect(text).toContain("Do not call any IA tool.");
    expect(text).not.toContain("submit_invention_build");
    expect(text).not.toContain("## Submit");
    expect(text.split("\n").length).toBeLessThan(120);
  });

  it("names the test command when the node has one", () => {
    const result = brief(base, "1.2");
    expect(result.ok && result.value).toContain("`node --test x.test.js`");
    expect(result.ok && result.value).toContain("in one test file");
    expect(result.ok && result.value).toContain(
      "Do not write the tests anywhere else",
    );
  });

  it("refuses undecided and non-leaf nodes", () => {
    expect(brief(base, "9")).toMatchObject({ error: { rule: "unknown_node" } });
    expect(brief(base, "1")).toMatchObject({
      error: { rule: "not_buildable" },
    });
    expect(brief(ledgerOf([node("1", null)]), "1")).toMatchObject({
      error: { rule: "not_decided" },
    });
  });
});

/** The brief of a one-leaf ledger that plans `files`, with the leaf's own test command when given. */
const leafBrief = (
  files: string[],
  test_command?: string[],
  extras?: BuilderBriefExtras,
): string => {
  const decision = leaf({
    files,
    ...(test_command !== undefined && { test_command }),
  });
  const ledger = ledgerOf([node("1", decision)]);
  const statuses = inventionStatuses(ledger);
  const result = inventionBuilderBrief(ledger, statuses, "1", extras);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const whatToDoOf = (text: string): string =>
  text.slice(text.indexOf("## What to do"));

const BOOT_SERIAL = ["make", "boot", "TEST=serial"];
const SERIAL_PAIR = "`tests/boot_serial.c`, `tests/boot_serial.expect`";
const SERIAL_TEST =
  "the boot test in `tests/boot_serial.c` and its expected serial lines in `tests/boot_serial.expect`";
const KERNEL_LINES =
  "the expected serial lines of the real kernel in `tests/boot_kernel.expect`";

describe("inventionBuilderBrief for a leaf with boot test files", () => {
  it("names both boot test files of an arch leaf with a boot command, and adds the kernel section without extras", () => {
    const text = leafBrief(["arch/serial.c", "arch/serial.h"], BOOT_SERIAL);
    expect(text).toContain(
      `- Write exactly these files: \`arch/serial.c\`, \`arch/serial.h\`, ${SERIAL_PAIR}.`,
    );
    expect(text).toContain(
      `- Write the tests that this command runs: \`make boot TEST=serial\`. Write ${SERIAL_TEST}.`,
    );
    expect(text).toContain(`- This node's boot test files: ${SERIAL_PAIR}.`);
    expect(text).not.toContain("in one test file");
    expect(text).toContain("Do not write the tests anywhere else");
    const section = text.indexOf("## Kernel conventions");
    expect(section).toBeGreaterThan(text.indexOf("## Upstream nodes"));
    expect(section).toBeLessThan(text.indexOf("## What to do"));
  });

  it("lists a planned boot test file once", () => {
    const planned = ["arch/serial.c", "tests/boot_serial.c"];
    const text = leafBrief(planned, BOOT_SERIAL);
    expect(text).toContain(
      `- Write exactly these files: \`arch/serial.c\`, ${SERIAL_PAIR}.`,
    );
    expect(text).toContain(`- This node's boot test files: ${SERIAL_PAIR}.`);
  });

  it("expects the boot test and its expect file of an arch leaf without a command", () => {
    const text = leafBrief(["arch/serial.c"]);
    expect(text).toContain(
      `- Write exactly these files: \`arch/serial.c\`, ${SERIAL_PAIR}.`,
    );
    expect(text).toContain(
      `- Write ${SERIAL_TEST}. IA expects them there and nowhere else.`,
    );
    expect(text).toContain("## Kernel conventions");
    expect(text).not.toContain("serial.test.c");
  });

  it("asks only for the test of the boot command when the arch files imply more", () => {
    const files = ["arch/idt.c", "arch/idt_stubs.S"];
    const run = leafBrief(files, ["make", "boot", "TEST=idt"]);
    expect(run).toContain(
      "- Write exactly these files: `arch/idt.c`, `arch/idt_stubs.S`, `tests/boot_idt.c`, `tests/boot_idt.expect`.",
    );
    expect(run).not.toContain("boot_idt_stubs");
    const found = leafBrief(files);
    expect(found).toContain(
      "- Write the boot test in `tests/boot_idt.c` and its expected serial lines in `tests/boot_idt.expect`; the boot test in `tests/boot_idt_stubs.c` and its expected serial lines in `tests/boot_idt_stubs.expect`. IA expects them there and nowhere else.",
    );
  });

  it("asks the leaf that owns src/kmain.c for the real kernel's expected lines", () => {
    const run = leafBrief(["src/kmain.c"], ["make", "boot"]);
    expect(run).toContain(
      "- Write exactly these files: `src/kmain.c`, `tests/boot_kernel.expect`.",
    );
    expect(run).toContain(
      `- Write the tests that this command runs: \`make boot\`. Write ${KERNEL_LINES}.`,
    );
    expect(run).toContain(
      "- This node's boot test files: `tests/boot_kernel.expect`.",
    );
    const planned = ["src/kmain.c", "tests/boot_kernel.expect"];
    expect(leafBrief(planned)).toContain(
      `- Write ${KERNEL_LINES}. IA expects them there and nowhere else.`,
    );
    expect(leafBrief(planned)).toContain(
      "- Write exactly these files: `src/kmain.c`, `tests/boot_kernel.expect`.",
    );
  });

  it("lists the expect file of a planned boot test that the boot command does not run", () => {
    const planned = ["arch/pic.c", "tests/boot_pic.c"];
    const text = leafBrief(planned, ["make", "boot", "TEST=irq"]);
    expect(text).toContain(
      "- Write exactly these files: `arch/pic.c`, `tests/boot_pic.c`, `tests/boot_pic.expect`, `tests/boot_irq.c`, `tests/boot_irq.expect`.",
    );
    expect(text).toContain(
      "- This node's boot test files: `tests/boot_pic.c`, `tests/boot_pic.expect`, `tests/boot_irq.c`, `tests/boot_irq.expect`.",
    );
    expect(text).toContain(
      "Write the boot test in `tests/boot_pic.c` and its expected serial lines in `tests/boot_pic.expect`; the boot test in `tests/boot_irq.c` and its expected serial lines in `tests/boot_irq.expect`.",
    );
  });

  it("names the host test too when a leaf without a command mixes src and arch files", () => {
    expect(leafBrief(["src/console.c", "arch/vga.c"])).toContain(
      "- Write the tests of its other files in `tests/test_console.c`, and the boot test in `tests/boot_vga.c` and its expected serial lines in `tests/boot_vga.expect`. IA expects them there and nowhere else.",
    );
    expect(leafBrief(["src/kmain.c", "src/banner.c"])).toContain(
      `- Write the tests of its other files in \`tests/test_banner.c\`, and ${KERNEL_LINES}. IA expects them there and nowhere else.`,
    );
    const planned = ["arch/vga.c", "src/console.c", "tests/test_console.c"];
    expect(leafBrief(planned)).toContain(
      "- Write the tests of its other files in `tests/test_console.c`, and the boot test in `tests/boot_vga.c`",
    );
  });

  it("names no host test for a leaf whose files are all on the test side", () => {
    const text = leafBrief(["tests/boot_kernel.expect"]);
    expect(text).toContain(
      `- Write ${KERNEL_LINES}. IA expects them there and nowhere else.`,
    );
    expect(text).not.toContain("a colocated test file");
  });
});

describe("inventionBuilderBrief in a kernel workspace", () => {
  const FMT = ["src/fmt.c", "src/fmt.h"];
  const HOST = ["make", "test", "TESTS=tests/test_fmt.c"];

  it("gives a pure src leaf the kernel section and its usual lines", () => {
    const plain = leafBrief(FMT, HOST);
    const kernel = leafBrief(FMT, HOST, { kernel: true });
    expect(plain).not.toContain("Kernel conventions");
    expect(plain).toContain(
      "- Write the tests that this command runs: `make test TESTS=tests/test_fmt.c`, in one test file.",
    );
    expect(kernel).toContain("## Kernel conventions");
    expect(kernel).not.toContain("This node's boot test files");
    expect(whatToDoOf(kernel)).toBe(whatToDoOf(plain));
    expect(leafBrief(FMT)).toContain(
      "- Write the tests in one test file, `tests/test_fmt.c`. IA expects the tests at that path only.",
    );
  });

  it("leaves the brief of a node leaf as it was, whatever the extras say", () => {
    const plain = brief(base, "1.1");
    const statuses = inventionStatuses(base);
    expect(inventionBuilderBrief(base, statuses, "1.1", {})).toEqual(plain);
    expect(
      inventionBuilderBrief(base, statuses, "1.1", { kernel: false }),
    ).toEqual(plain);
    expect(plain.ok && plain.value).not.toContain("Kernel conventions");
    expect(plain.ok && whatToDoOf(plain.value)).toBe(
      [
        "## What to do",
        "IA builds and submits this node for you.",
        "- Write exactly these files: `src/a.ts`, `src/b.ts`.",
        "- Write the tests in one test file, `src/a.test.ts`. IA expects the tests at that path only.",
        "- Do not write the tests anywhere else, and do not write the same tests twice.",
        "- Run the tests if you can.",
        "- Do not edit any other file. Do not call any IA tool.",
        "- Keep the implementation under 120 non-blank lines; the limit is 240 if it must spill into more files.",
      ].join("\n"),
    );
  });
});

describe("expectedTestPath", () => {
  it("uses a test file the decision plans, else the colocated test of the first source", () => {
    expect(expectedTestPath(["src/wc.js", "test/wc.test.js"])).toBe(
      "test/wc.test.js",
    );
    expect(expectedTestPath(["test/wc.test.js", "src/wc.js"])).toBe(
      "test/wc.test.js",
    );
    expect(expectedTestPath(["src/wc.js", "src/cli.js"])).toBe(
      "src/wc.test.js",
    );
  });

  it("names the test the runner of a C, kernel, Python or Go source discovers", () => {
    expect(expectedTestPath(["src/fmt.c", "src/fmt.h"])).toBe(
      "tests/test_fmt.c",
    );
    expect(expectedTestPath(["arch/serial.c"])).toBe("tests/boot_serial.c");
    expect(expectedTestPath(["arch/serial.h", "arch/serial.c"])).toBe(
      "tests/boot_serial.c",
    );
    expect(expectedTestPath(["arch/idt.S"])).toBe("tests/boot_idt.c");
    expect(expectedTestPath(["pkg/z.py"])).toBe("pkg/test_z.py");
    expect(expectedTestPath(["pkg/w.go"])).toBe("pkg/w_test.go");
    expect(expectedTestPath(["src/view.jsx"])).toBe("src/view.test.js");
  });

  it("takes the first source that has a test, and never an expect file as a source", () => {
    const expectFirst = ["tests/boot_serial.expect", "arch/serial.c"];
    expect(expectedTestPath(expectFirst)).toBe("tests/boot_serial.c");
    expect(expectedTestPath(["notes.md", "src/a.ts"])).toBe("src/a.test.ts");
    expect(expectedTestPath(["arch/serial.c", "tests/boot_uart.c"])).toBe(
      "tests/boot_uart.c",
    );
    expect(expectedTestPath(["docs/notes.md"])).toBe("docs/notes.test.md");
    expect(expectedTestPath(["tests/boot_serial.expect"])).toBe(
      "a colocated test file",
    );
  });

  it("names the kernel's expect file for a leaf whose only tested source is src/kmain.c", () => {
    const lines = "tests/boot_kernel.expect";
    expect(expectedTestPath(["src/kmain.c"])).toBe(lines);
    expect(expectedTestPath(["src/kmain.c", lines])).toBe(lines);
    expect(expectedTestPath(["src/kmain.c", "src/banner.c"])).toBe(
      "tests/test_banner.c",
    );
  });
});

describe("colocatedTestName", () => {
  it("handles extensions, dotted directories and no files", () => {
    expect(colocatedTestName(["src/a.ts"])).toBe("src/a.test.ts");
    expect(colocatedTestName(["a.b/run"])).toBe("a.b/run.test");
    expect(colocatedTestName([])).toBe("a colocated test file");
  });
});
