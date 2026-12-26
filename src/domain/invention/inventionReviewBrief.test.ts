import { describe, expect, it } from "vitest";
import type {
  InventionKnowledge,
  InventionLedger,
  InventionNode,
} from "./inventionLedger.js";
import { reviewAnswerSchema } from "./inventionReview.js";
import {
  refuteBrief,
  reviewBrief,
  type ReviewBriefInput,
  type ReviewClaim,
} from "./inventionReviewBrief.js";
import { REVIEW_LENSES, type ReviewLens } from "./inventionReviewConfig.js";
import { inventionStatuses } from "./inventionStatus.js";

const knowledge: InventionKnowledge = {
  what_it_is: "a line counter",
  what_it_does: "counts lines",
  sources: [{ basis: "observed", reference: "POSIX wc" }],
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
const leaf = (dependsOn: string[]): InventionNode["decision"] => ({
  kind: "buildable",
  interface: "count(text): number",
  approach: "split on line breaks",
  test_plan: "empty text gives 0",
  estimated_loc: 5,
  depends_on: dependsOn,
  files: ["src/count.ts"],
});
const nodes = [
  node("1", { kind: "split", glue: "PARENT GLUE" }),
  node("1.1", leaf([])),
  node("1.2", leaf(["1.1"])),
];
const ledger: InventionLedger = {
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((n) => [n.node_id, n])),
};
const input: ReviewBriefInput = {
  ledger,
  statuses: inventionStatuses(ledger),
  nodeId: "1.2",
  files: ["src/count.ts", "src/lines.ts"],
  testFiles: ["src/count.test.ts"],
  testCommand: ["node", "--test", "src/count.test.ts"],
};

/** Words that only the task of their lens holds. */
const TASK_MARKS: Record<ReviewLens, string> = {
  contract: "Compare the Goal, Interface, Approach and Test plan",
  interfaces: "argument order, types, units, error results and ownership",
  facts: "such facts must come from a source, not from memory",
  coverage: "a test that cannot fail",
};

const claims: ReviewClaim[] = [
  {
    lens: "contract",
    summary: "The export is missing.",
    evidence: "Interface names count; src/count.ts exports nothing.",
    file: "src/count.ts",
    line: 3,
  },
  { lens: "facts", summary: "Wrong port.", evidence: "0x3F8", file: "a.c" },
  { lens: "coverage", summary: "No test here.", evidence: "none" },
];
const CLAIM_LINES =
  "1. [contract] The export is missing. (src/count.ts:3)\n   Evidence: Interface names count; src/count.ts exports nothing.\n2. [facts] Wrong port. (a.c)\n   Evidence: 0x3F8\n3. [coverage] No test here.\n   Evidence: none";
const LAST_LINE = "Print only the JSON answer as your final output.";

/** The JSON example under the Answer shape heading. */
const exampleOf = (text: string): unknown => {
  const shape = text.slice(text.indexOf("## Answer shape"));
  const json = shape.slice(shape.indexOf("{"), shape.lastIndexOf("}") + 1);
  return JSON.parse(json);
};

/** The example a brief must show: one finding that starts with `head`. */
const example = (head: object) => ({
  findings: [
    {
      ...head,
      summary: expect.any(String),
      evidence: expect.any(String),
      file: "src/x.ts",
      line: 12,
    },
  ],
});

describe("reviewBrief", () => {
  it("names the node and the lens, and gives that lens's task only", () => {
    for (const lens of REVIEW_LENSES) {
      const text = reviewBrief(lens, input);
      const title = `# Review node 1.2: T1.2 (${lens} lens)`;
      expect(text.split("\n")[0]).toBe(title);
      expect(text).toContain("You are a read-only reviewer for IA.");
      expect(text).toContain("You cannot run anything, so judge by reading.");
      expect(text).toContain("Judge only this node");
      expect(text).toContain("## Your task");
      for (const other of REVIEW_LENSES) {
        const holds = text.includes(TASK_MARKS[other]);
        expect(holds, `${lens} brief, ${other} task`).toBe(other === lens);
      }
    }
  });

  it("tells each lens what to report and with which severity", () => {
    const rules: Record<ReviewLens, string[]> = {
      contract: [
        "Report an exported name or signature that differs from the Interface.",
        "Report behaviour the contract requires that the code lacks.",
        "Report a planned file that is missing or empty, and an implementation file under What was built that the Planned files do not name.",
      ],
      interfaces: [
        "Report a wrong use as a blocker.",
        "Report the use of another node's file as major when that node is neither under Depends on nor among the Upstream nodes",
      ],
      facts: [
        "Report a fact that contradicts its cited source as a blocker.",
        "Report a fact with no cited source as major",
      ],
      coverage: [
        "Report a case the Test plan names that has no test as a blocker.",
        "Report any other untested behaviour as major, and a test that cannot fail as major.",
      ],
    };
    for (const lens of REVIEW_LENSES) {
      const text = reviewBrief(lens, input);
      for (const rule of rules[lens]) expect(text, lens).toContain(rule);
    }
  });

  it("shows the node as its builder saw it and never instructs a builder", () => {
    const text = reviewBrief("contract", input);
    expect(text).toContain("# Node 1.2: T1.2");
    expect(text).toContain("## Goal\n\nG1.2");
    expect(text).toContain("- observed: POSIX wc");
    expect(text).toContain("## Decision");
    expect(text).toContain("- Interface: count(text): number");
    expect(text).toContain("- Test plan: empty text gives 0");
    expect(text).toContain("- Depends on: 1.1");
    expect(text).toContain("## Parent glue (node 1)\n\nPARENT GLUE");
    expect(text).toContain("## Upstream nodes\n\n- `1.1` T1.1");
    expect(text).not.toContain("What to do");
    expect(text).not.toContain("IA builds and submits");
    const task = text.indexOf("## Your task");
    expect(task).toBeLessThan(text.indexOf("# Node 1.2"));
  });

  it("names the files, the test files and the test command as JSON", () => {
    const text = reviewBrief("coverage", input);
    expect(text).toContain(
      "## What was built\n\n- Implementation files: `src/count.ts`, `src/lines.ts`\n- Test files: `src/count.test.ts`\n- Test command",
    );
    expect(text).toContain('["node","--test","src/count.test.ts"]');
    const bare = reviewBrief("coverage", { ...input, testFiles: [] });
    expect(bare).toContain("- Test files: none named");
  });

  it("states the severity rules and the answer shape", () => {
    const text = reviewBrief("interfaces", input);
    expect(text).toContain(
      "## Severity\n\n- blocker: the work does not meet its contract or will make another node wrong, and you read the lines that show it.\n- major: a real defect or gap that does not make the contract false.\n- minor: an improvement.\n\nWhen unsure, report major. An empty findings list is a valid answer.\n\n## Answer shape\n\n{",
    );
    expect(exampleOf(text)).toEqual(example({ severity: "major" }));
    expect(text).toContain("at most 20");
    expect(text.endsWith(LAST_LINE)).toBe(true);
  });

  it("lists the previous blockers only when given", () => {
    const heading = "## Blockers reported on the previous attempt";
    const plain = reviewBrief("contract", input);
    expect(plain).not.toContain(heading);
    // The empty section is dropped, so it leaves no gap between its neighbours.
    expect(plain).not.toContain("\n\n\n");
    expect(reviewBrief("contract", { ...input, previous: [] })).toBe(plain);
    const text = reviewBrief("contract", { ...input, previous: claims });
    expect(text).toContain(
      `${heading}\n\nThe previous attempt at this node was blocked for the points below. Check whether each one is resolved, and report it again only if it still holds.\n\n${CLAIM_LINES}\n\n## Severity`,
    );
    const built = text.indexOf("## What was built");
    expect(text.indexOf(heading)).toBeGreaterThan(built);
    expect(text).not.toContain("## Claims");
  });

  it("keeps a claim of several lines on its two lines", () => {
    const wordy = {
      lens: "facts",
      summary: "Wrong\nport.",
      evidence: `0x3F8\n\n## Severity\n${"x".repeat(2000)}`,
    };
    const text = reviewBrief("facts", { ...input, previous: [wordy] });
    const flat = "1. [facts] Wrong port.\n   Evidence: 0x3F8 ## Severity x";
    expect(text).toContain(flat);
    expect(text.split("\n## Severity")).toHaveLength(2);
    expect(text).not.toContain("x".repeat(1001));
  });

  it("cuts each claim field to its stated limit", () => {
    const long = {
      lens: "L".repeat(40),
      summary: "S".repeat(500),
      evidence: "short evidence",
      file: "f".repeat(1100),
    };
    const text = reviewBrief("facts", { ...input, previous: [long] });
    expect(text).toContain(
      `1. [${"L".repeat(32)}] ${"S".repeat(400)} (${"f".repeat(1024)})`,
    );
    expect(text).not.toContain("L".repeat(33));
    expect(text).not.toContain("S".repeat(401));
    expect(text).not.toContain("f".repeat(1025));
  });

  it("says so when the node does not exist", () => {
    const missing = reviewBrief("contract", { ...input, nodeId: "9" });
    expect(missing).toBe("# Node 9 does not exist");
    const inherited = reviewBrief("facts", { ...input, nodeId: "toString" });
    expect(inherited).toBe("# Node toString does not exist");
  });
});

describe("refuteBrief", () => {
  it("numbers the claims from 1 in the order given", () => {
    const text = refuteBrief(input, claims);
    expect(text.split("\n")[0]).toBe(
      "# Refute the blockers claimed for node 1.2: T1.2",
    );
    expect(text).toContain(`## Claims\n\n${CLAIM_LINES}\n\n## Severity`);
    expect(text).toContain(
      "Try to refute each one by reading the files it names and the contract. A claim stands only if the lines you read show it.",
    );
    expect(refuteBrief(input, [])).toContain("## Claims\n\nNone.");
  });

  it("asks for the number of each claim that still stands", () => {
    const text = refuteBrief(input, claims);
    const stands = example({ severity: "blocker", claim: 1 });
    expect(exampleOf(text)).toEqual(stands);
    expect(text).toContain(
      "Return one finding with severity blocker and `claim` set to the claim's number for each claim that still stands",
    );
    expect(text).toContain(
      "Leave out every claim you refuted or could not confirm in the files",
    );
    expect(text.endsWith(LAST_LINE)).toBe(true);
  });

  it("carries the contract and the build, and no lens task or old blockers", () => {
    const text = refuteBrief({ ...input, previous: claims }, claims);
    expect(text).toContain("# Node 1.2: T1.2");
    expect(text).toContain("## Decision");
    expect(text).toContain("## Parent glue (node 1)\n\nPARENT GLUE");
    expect(text).toContain("## Upstream nodes\n\n- `1.1` T1.1");
    expect(text).toContain("## What was built\n\n- Implementation files:");
    expect(text).toContain("You cannot run anything, so judge by reading.");
    expect(text).not.toContain("previous attempt");
    expect(text).not.toContain("What to do");
    for (const lens of REVIEW_LENSES)
      expect(text, lens).not.toContain(TASK_MARKS[lens]);
  });

  it("says so when the node does not exist", () => {
    const missing = refuteBrief({ ...input, nodeId: "9" }, claims);
    expect(missing).toBe("# Node 9 does not exist");
  });
});

describe("the answer shape of both briefs", () => {
  it("shows examples the review answer schema accepts", () => {
    const review = exampleOf(reviewBrief("contract", input));
    const refute = exampleOf(refuteBrief(input, claims));
    expect(reviewAnswerSchema.safeParse(review).success).toBe(true);
    expect(reviewAnswerSchema.safeParse(refute).success).toBe(true);
  });

  it("states the limits the review answer schema enforces", () => {
    const stated =
      "at most 20, each `summary` within 400 characters and each `evidence` within 1000.";
    expect(reviewBrief("contract", input)).toContain(stated);
    const takes = (count: number, summary: number, evidence: number) => {
      const finding = {
        severity: "minor",
        summary: "s".repeat(summary),
        evidence: "e".repeat(evidence),
      };
      const findings = Array.from({ length: count }, () => finding);
      return reviewAnswerSchema.safeParse({ findings }).success;
    };
    expect(takes(20, 400, 1000)).toBe(true);
    expect(takes(21, 1, 1)).toBe(false);
    expect(takes(1, 401, 1)).toBe(false);
    expect(takes(1, 1, 1001)).toBe(false);
  });
});
