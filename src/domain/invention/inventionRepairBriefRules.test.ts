import { describe, expect, it } from "vitest";
import { RED_RULE, brief, failed } from "./inventionRepairBrief.fixture.js";
import { repairAttemptNote } from "./inventionRepairBrief.js";
import type { RepairTarget } from "./inventionRepairRequests.js";

// The rules of a repair brief, the wording of a change order, and the note of a failed attempt.

const ASKED = "- Add a test of the fault to the leaf you fix where you can.";
const CHANGE = "Give the queue a length field and keep it current.";
/** The brief of a change order that `make test` checks. */
const orderBrief = (over: Partial<RepairTarget> = {}): string =>
  brief({ failure: { ...failed(""), change: CHANGE }, ...over });

describe("repairBrief rules", () => {
  it("demands a failing test with require_red and asks for one without", () => {
    const strict = brief();
    const loose = brief({ require_red: false });
    expect(strict).toContain(`\n${RED_RULE}\n`);
    expect(strict).not.toContain(ASKED);
    expect(loose).toContain(`\n${ASKED}\n`);
    expect(loose).not.toContain("Before you fix a leaf");
    // The line of the one suspect, then the eight rules.
    expect(loose.match(/^- /gmu)).toHaveLength(9);
    expect(strict.match(/^- /gmu)).toHaveLength(9);
  });

  it("leaves out the rule on the failing node's tests when it records none", () => {
    const text = brief({ test_files: [] });
    expect(text).not.toContain("Do not change the test files");
    expect(text.match(/^- /gmu)).toHaveLength(8);
    expect(brief()).toContain(
      "\n- Do not change the test files of the failing node: `tests/boot_all.c`. IA restores them.\n",
    );
  });

  it("writes a change order in place of what fails", () => {
    const text = orderBrief();
    expect(text).toContain(
      `# Repair node 1: Kernel\n\n## Change order\n\n${CHANGE}\n\nWhen you are done this command must pass:\n\n\`make test\`\n\n## The node`,
    );
    expect(text).not.toContain("## What fails");
    expect(text).not.toContain("This command fails:");
    expect(text).not.toContain("The end of its output:");
    expect(text).not.toContain("It printed no output.");
  });

  it("words the rules of a change order for a change, not a fault", () => {
    const text = orderBrief();
    const rules = [
      "- Make the change in the source of the listed leaves, so that the command passes.",
      "- Before you change a leaf, add a test to its test file that fails without the change. IA runs your new tests against the old code and refuses a change whose tests do not fail there.",
      "- Do not change the test files of node 1: `tests/boot_all.c`. IA restores them.",
      "- Run the tests of each leaf you change, then the command above, if you can.",
    ];
    for (const rule of rules) expect(text, rule).toContain(`\n${rule}\n`);
    expect(text).not.toContain("fault");
    expect(text).not.toContain("failing");
    expect(orderBrief({ require_red: false })).toContain(
      "\n- Add a test of the change to each leaf you change where you can.\n",
    );
  });
});

describe("repairAttemptNote", () => {
  const NOTHING = { restored: [], removed: [] };

  it("says why the attempt failed and what IA undid", () => {
    const why = "Node 1.1: its old tests fail on your change:\nFAIL";
    const undone = {
      restored: ["tests/boot_all.c", "Makefile"],
      removed: ["src/a.test.ts"],
    };
    expect(repairAttemptNote(2, why, undone)).toBe(
      [
        "",
        "",
        "## Attempt 2 failed",
        "",
        "Node 1.1: its old tests fail on your change:",
        "FAIL",
        "IA restored files you may not change: tests/boot_all.c, Makefile",
        "IA removed new tests of the listed leaves: src/a.test.ts",
      ].join("\n"),
    );
  });

  it("names no list when IA undid nothing", () => {
    const why = "The builder changed no listed file.";
    const removed = { ...NOTHING, removed: ["src/a.test.ts"] };
    expect(repairAttemptNote(1, why, NOTHING)).toBe(
      "\n\n## Attempt 1 failed\n\nThe builder changed no listed file.",
    );
    expect(repairAttemptNote(1, why, removed)).toBe(
      "\n\n## Attempt 1 failed\n\nThe builder changed no listed file.\nIA removed new tests of the listed leaves: src/a.test.ts",
    );
  });

  it("follows the brief as a new section", () => {
    const note = repairAttemptNote(1, "It failed.", NOTHING);
    expect(`${brief()}${note}`).toContain(
      "- Do not call any IA tool.\n\n## Attempt 1 failed\n\nIt failed.",
    );
  });
});
