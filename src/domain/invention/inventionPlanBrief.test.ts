import { describe, expect, it } from "vitest";
import { KERNEL_PLAN_CONVENTIONS } from "./inventionKernelConventions.js";
import { applyInventionCommand } from "./inventionMethod.js";
import { NESTED_DECISION_LINE } from "./inventionNestedBrief.js";
import { planBrief } from "./inventionPlanBrief.js";
import { inventionStatuses } from "./inventionStatus.js";
import { startInvention } from "./inventionUnderstanding.js";

const sources = [{ basis: "observed" as const, reference: "r" }];

const ledgerWithSplit = () => {
  let ledger = startInvention("Counter", "count lines");
  for (const command of [
    {
      kind: "record_knowledge" as const,
      node_id: "1",
      knowledge: { what_it_is: "x", what_it_does: "y", sources },
    },
    {
      kind: "decide" as const,
      node_id: "1",
      decision: {
        kind: "split" as const,
        glue: "pipe counts to output",
        children: [
          { title: "Reader", goal: "read files" },
          { title: "Printer", goal: "print totals" },
        ],
      },
    },
  ]) {
    const next = applyInventionCommand(ledger, command);
    if (!next.ok) throw new Error(next.error.message);
    ledger = next.value;
  }
  return ledger;
};

describe("planBrief workspace conventions", () => {
  it("adds corpus guidance after the configured diff command for a compiler", () => {
    const ledger = startInvention("Tiny", "a compiler for Tiny");
    const statuses = inventionStatuses(ledger);
    const diffCommand = ["node", "scripts/ia.mjs", "invention-diff"];
    const text = planBrief(ledger, statuses, "1", { diffCommand });
    expect(text).toMatch(
      /## Differential test runner[\s\S]*## Compiler conventions[\s\S]*## Rules/u,
    );
    expect(text).toContain("invention-fuzz");
    expect(planBrief(ledger, statuses, "1", { kernel: true })).not.toContain(
      "## Compiler conventions",
    );
  });

  it("adds device and guest conventions to a relevant x86-64 kernel goal", () => {
    const ledger = startInvention(
      "Kernel",
      "boot a guest image and draw on a virtio GPU",
    );
    const text = planBrief(ledger, inventionStatuses(ledger), "1", {
      kernelBrief: { x64: true, drivers: { frameFiles: "per-frame" } },
    });
    expect(text).toContain("enters long mode");
    expect(text).toContain("tests/boot_<name>.<frame>.frame");
    expect(text).toContain("ia invention-image --manifest");
    expect(text).not.toContain("compiled for the 32-bit kernel");
  });
});

describe("planBrief", () => {
  it("includes the nested decision example only when the brief offers nesting", () => {
    const ledger = ledgerWithSplit();
    const statuses = inventionStatuses(ledger);
    const plain = planBrief(ledger, statuses, "1.1");
    const offered = planBrief(ledger, statuses, "1.1", { nested: true });
    expect(plain).not.toContain("## Nested inventions");
    expect(plain).not.toContain(NESTED_DECISION_LINE);
    expect(offered).toContain("## Nested inventions");
    expect(offered).toContain(NESTED_DECISION_LINE);
  });

  it("asks for integration tests on a pipeline split, an end-to-end test_command, and diff", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1");
    expect(text).toContain("pipeline");
    expect(text).toContain('set integration "tests" on that split');
    expect(text).toContain("test_command");
    expect(text).toContain("ia invention-diff");
    expect(text).not.toContain("unless the glue needs its own test");
  });

  it("tells the planner each leaf owns its files", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1");
    expect(text).toContain(
      "Each leaf owns its files: never name another leaf's file in a title or interface; give new code its own file that imports the other.",
    );
  });

  it("names the invention, node, parent glue and sibling", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1");
    expect(text).toContain("Counter");
    expect(text).toContain("count lines");
    expect(text).toContain("Reader");
    expect(text).toContain("pipe counts to output");
    expect(text).toContain("Printer");
    expect(text).toContain("knowledge and a decision");
    expect(text).toContain("exactly two children");
    expect(text).toContain("120");
    expect(text).toContain('"knowledge"');
    expect(text).toContain("plan-1.1.answer.json");
  });

  it("lists prior-art candidates", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1", {
      priorArt: [
        {
          source: {
            kind: "package",
            ecosystem: "npm",
            name: "glob",
            version: "1.0.0",
          },
          provides: "file matching",
          why: "name match",
        },
      ],
    });
    expect(text).toContain("Prior-art candidates");
    expect(text).toContain("file matching");
    expect(text).toContain("copy its version exactly");
  });

  it("says why the last decision failed, before the rules", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1", {
      previous: 'wc --version printed "wc 0.10.0", which lacks 9.7',
    });
    expect(text).toContain("## The last decision failed");
    expect(text).toContain("which lacks 9.7");
    expect(text.indexOf("last decision failed")).toBeLessThan(
      text.indexOf("## Rules"),
    );
    expect(planBrief(ledger, inventionStatuses(ledger), "1.1")).not.toContain(
      "last decision failed",
    );
  });

  it("adds the C conventions when the runner is make test", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1", {
      runner: ["make", "test"],
    });
    expect(text).toContain("Tests run with `make test`");
    expect(text).toContain("C11");
    expect(text).toContain("src/x.c");
    expect(text).toContain("tests/test_x.c");
    expect(text).toContain("check.h");
    expect(text).toContain('["make","test","TESTS=tests/test_x.c"]');
    const node = planBrief(ledger, inventionStatuses(ledger), "1.1", {
      runner: ["npm", "test", "--"],
    });
    expect(node).not.toContain("C11");
  });

  it("names the workspace's test runner so the plan uses its language", () => {
    const ledger = ledgerWithSplit();
    const text = planBrief(ledger, inventionStatuses(ledger), "1.1", {
      runner: ["npm", "test", "--"],
    });
    expect(text).toContain("## Workspace");
    expect(text).toContain("Tests run with `npm test --`");
    expect(text).toContain("a directory argument such as test/ runs nothing.");
    expect(text).toContain(
      "A test_command is an argv list: the program first, each word its own element.",
    );
    expect(planBrief(ledger, inventionStatuses(ledger), "1.1")).not.toContain(
      "## Workspace",
    );
  });

  it("names the differential test runner's argv only when the machine has one", () => {
    const ledger = ledgerWithSplit();
    const statuses = inventionStatuses(ledger);
    const diffCommand = ["/n/node", "/r/scripts/ia.mjs", "invention-diff"];
    const text = planBrief(ledger, statuses, "1.1", { diffCommand });
    expect(text).toContain(
      'The differential test runner on this machine is ["/n/node","/r/scripts/ia.mjs","invention-diff"]; give it --subject and --oracle as JSON argv arrays and --corpus a glob, e.g. test_command: ["/n/node","/r/scripts/ia.mjs","invention-diff","--subject","[\\"node\\",\\"bin/compile.mjs\\"]","--oracle","[\\"node\\",\\"ref/interpret.mjs\\"]","--corpus","corpus/*.src"].',
    );
    const plain = planBrief(ledger, statuses, "1.1");
    expect(plain).toContain("ia invention-diff");
    expect(plain).not.toContain("on this machine");
  });

  it("asks for leaves at the small size only when told one", () => {
    const ledger = ledgerWithSplit();
    const statuses = inventionStatuses(ledger);
    const plain = planBrief(ledger, statuses, "1.1");
    expect(plain).not.toContain("## Small leaves");
    expect(plain).not.toContain("cheaper model");
    const small = planBrief(ledger, statuses, "1.1", { smallLoc: 40 });
    expect(small).toContain("## Small leaves");
    expect(small).toContain("at most 40 non-blank lines");
    expect(small).toContain("prefer splitting");
    expect(planBrief(ledger, statuses, "1.1", { smallLoc: 25 })).toContain(
      "at most 25 non-blank lines",
    );
  });
});

describe("planBrief in a kernel workspace", () => {
  const ledger = ledgerWithSplit();
  const statuses = inventionStatuses(ledger);
  const runner = ["make", "test"];

  it("puts the whole kernel section between the C conventions and the rules", () => {
    const text = planBrief(ledger, statuses, "1.1", { runner, kernel: true });
    expect(text).toContain(
      `may define \`main\`.\n\n${KERNEL_PLAN_CONVENTIONS}\n\n## Rules`,
    );
  });

  it("leaves the section out without the flag, and without a make test runner", () => {
    const npm = { runner: ["npm", "test", "--"], kernel: true };
    const plain = planBrief(ledger, statuses, "1.1", { runner });
    const bare = planBrief(ledger, statuses, "1.1", { kernel: true });
    const node = planBrief(ledger, statuses, "1.1", npm);
    for (const text of [plain, bare, node])
      expect(text).not.toContain("## Kernel conventions");
    expect(plain).toContain("This is a C workspace");
  });
});
