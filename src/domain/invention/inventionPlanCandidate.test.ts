import { describe, expect, it } from "vitest";
import type { InventionKnowledge, InventionLedger } from "./inventionLedger.js";
import {
  applyInventionCommand,
  type InventionCommand,
} from "./inventionMethod.js";
import { parsePlanAnswer, type PlanAnswer } from "./inventionPlanAnswer.js";
import {
  PANEL_ANGLES,
  angleSection,
  candidateRefusal,
  candidateSummary,
  judgeSection,
  panelAngleId,
} from "./inventionPlanCandidate.js";
import { planPanelSchema } from "./inventionPlanPanel.js";
import { startInvention } from "./inventionUnderstanding.js";

const knowledge: InventionKnowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "derived", reference: "reasoning" }],
};
const split = {
  kind: "split",
  glue: "join",
  children: [
    { title: "left", goal: "left goal" },
    { title: "right", goal: "right goal" },
  ],
} as const;
const leaf = (extra: Record<string, unknown> = {}) => ({
  kind: "buildable",
  interface: "f()",
  approach: "a",
  test_plan: "t",
  estimated_loc: 30,
  depends_on: [],
  files: ["src/f.ts"],
  ...extra,
});

/** A planner answer with the real parsed shape. */
const parsed = (body: unknown): PlanAnswer => {
  const result = parsePlanAnswer(JSON.stringify(body));
  if (!result.ok) throw new Error(result.error);
  return result.value;
};
const answerOf = (decision: unknown): PlanAnswer =>
  parsed({ knowledge, decision });
const bareAnswerOf = (decision: unknown): PlanAnswer => parsed({ decision });
const cited = parsed({
  knowledge: {
    ...knowledge,
    sources: [
      {
        basis: "observed",
        reference: "a tool result",
        evidence_id: `ev_${"a".repeat(64)}`,
      },
    ],
  },
  decision: split,
});

const applied = (
  ledger: InventionLedger,
  commands: readonly InventionCommand[],
): InventionLedger => {
  let current = ledger;
  for (const command of commands) {
    const done = applyInventionCommand(current, command);
    if (!done.ok) throw new Error(done.error.message);
    current = done.value;
  }
  return current;
};
const know = (nodeId: string): InventionCommand => ({
  kind: "record_knowledge",
  node_id: nodeId,
  knowledge,
});
const fresh = (): InventionLedger => startInvention("demo", "Build the demo");
/** The root is known and split; its children 1.1 and 1.2 have nothing recorded. */
const tree = (): InventionLedger =>
  applied(fresh(), [
    know("1"),
    { kind: "decide", node_id: "1", decision: split },
  ]);

describe("panel angles", () => {
  const seats = [0, 1, 2, 3, 4];

  it("lists the five angles in seat order", () => {
    expect(PANEL_ANGLES.map((angle) => angle.id)).toEqual([
      "simplest",
      "riskiest",
      "testable",
      "reuse",
      "interfaces",
    ]);
  });

  it("has one angle for every seat of the largest panel", () => {
    const fits = (size: number) => planPanelSchema.safeParse({ size }).success;
    expect(fits(PANEL_ANGLES.length)).toBe(true);
    expect(fits(PANEL_ANGLES.length + 1)).toBe(false);
  });

  it("writes each angle as two or three sentences", () => {
    for (const { text } of PANEL_ANGLES) {
      expect(text.endsWith(".")).toBe(true);
      expect(text.split(". ").length).toBeGreaterThanOrEqual(2);
      expect(text.split(". ").length).toBeLessThanOrEqual(3);
    }
  });

  it("gives each seat a section of its own under the same heading", () => {
    const sections = seats.map((seat) => angleSection(seat));
    expect(new Set(sections).size).toBe(5);
    for (const seat of seats) {
      const section = sections[seat] ?? "";
      expect(section.startsWith("## Your angle\n\n")).toBe(true);
      expect(section).toContain(PANEL_ANGLES[seat]?.text ?? "no angle");
      expect(section).toContain("a judge will choose between the answers");
      expect(section).toContain("every rule of this brief still applies");
    }
  });

  it("wraps after the fifth seat", () => {
    expect(angleSection(5)).toBe(angleSection(0));
    expect(angleSection(7)).toBe(angleSection(2));
    expect(seats.map((seat) => panelAngleId(seat + 5))).toEqual(
      PANEL_ANGLES.map((angle) => angle.id),
    );
    expect(panelAngleId(-1)).toBe("interfaces");
  });

  it("gives a seat that is no whole number the first angle", () => {
    expect(panelAngleId(Number.NaN)).toBe("simplest");
    expect(angleSection(1.5)).toBe(angleSection(0));
  });
});

describe("candidateRefusal", () => {
  it("accepts a valid split of a fresh root that brings its knowledge, and writes nothing", () => {
    const ledger = fresh();
    const before = structuredClone(ledger);
    expect(candidateRefusal(ledger, "1", answerOf(split))).toBeNull();
    expect(ledger).toEqual(before);
  });

  it("requires knowledge for a node that has none", () => {
    expect(candidateRefusal(fresh(), "1", bareAnswerOf(split))).toBe(
      "knowledge is required: this node has none recorded yet.",
    );
  });

  it("refuses knowledge whose sources cite evidence_id", () => {
    expect(candidateRefusal(fresh(), "1", cited)).toBe(
      "knowledge refused: sources cite evidence_id, and a planner answer names no evidence bundle.",
    );
  });

  it("takes a decision alone once the node's knowledge is recorded, and ignores knowledge the answer repeats", () => {
    const known = applied(fresh(), [know("1")]);
    expect(candidateRefusal(known, "1", bareAnswerOf(split))).toBeNull();
    expect(candidateRefusal(known, "1", cited)).toBeNull();
  });

  it("refuses a dependency on a node that comes later, as the tree rules do", () => {
    const later = answerOf(leaf({ depends_on: ["1.2"] }));
    expect(candidateRefusal(tree(), "1.1", later)).toMatch(
      /^decision refused: Dependency 1\.2 does not come before this node/u,
    );
    expect(candidateRefusal(tree(), "1.1", answerOf(leaf()))).toBeNull();
  });

  it("refuses a leaf that names another leaf's planned file without depending on it, as the guard does", () => {
    const ledger = applied(tree(), [
      know("1.1"),
      {
        kind: "decide",
        node_id: "1.1",
        decision: {
          kind: "buildable",
          interface: "parse()",
          approach: "a",
          test_plan: "t",
          estimated_loc: 10,
          depends_on: [],
          files: ["src/left.ts"],
        },
      },
    ]);
    const uses = (dependsOn: string[]): PlanAnswer =>
      answerOf(
        leaf({
          interface: "run() calls parse() of src/left.ts",
          files: ["src/right.ts"],
          depends_on: dependsOn,
        }),
      );
    expect(candidateRefusal(ledger, "1.2", uses([]))).toBe(
      "decision refused: This leaf uses src/left.ts, which node 1.1 owns; add 1.1 to depends_on (it is built first), or give this leaf its own file.",
    );
    expect(candidateRefusal(ledger, "1.2", uses(["1.1"]))).toBeNull();
  });

  it("refuses a node that is already decided", () => {
    expect(candidateRefusal(tree(), "1", answerOf(split))).toMatch(
      /^decision refused: Node 1 already has a split decision\./u,
    );
  });

  it("refuses a split the tree rules call trivial", () => {
    const [left] = split.children;
    const same = { ...split, children: [left, left] };
    expect(candidateRefusal(fresh(), "1", answerOf(same))).toMatch(
      /^decision refused: The children must differ/u,
    );
  });

  it("names a node that does not exist", () => {
    expect(candidateRefusal(fresh(), "1.2", answerOf(split))).toBe(
      "Node 1.2 does not exist.",
    );
  });
});

describe("candidateSummary", () => {
  it("says why a candidate was refused, also when its answer is given", () => {
    const refusal = "knowledge is required: this node has none recorded yet.";
    const expected = `simplest: refused: ${refusal}`;
    expect(candidateSummary("simplest", { refusal })).toBe(expected);
    expect(
      candidateSummary("simplest", { answer: answerOf(split), refusal }),
    ).toBe(expected);
  });

  it("names both children of a split, and its integration test", () => {
    expect(candidateSummary("riskiest", { answer: answerOf(split) })).toBe(
      'riskiest: split into "left" and "right"',
    );
    const tested = answerOf({ ...split, integration: "tests" });
    expect(candidateSummary("riskiest", { answer: tested })).toBe(
      'riskiest: split into "left" and "right" with an integration test',
    );
    const plain = answerOf({ ...split, integration: "none" });
    expect(candidateSummary("riskiest", { answer: plain })).toBe(
      'riskiest: split into "left" and "right"',
    );
  });

  it("gives the size and the file count of a buildable", () => {
    expect(candidateSummary("testable", { answer: answerOf(leaf()) })).toBe(
      "testable: buildable, 30 lines, 1 file(s)",
    );
    const two = leaf({ estimated_loc: 120, files: ["src/f.ts", "src/g.ts"] });
    expect(candidateSummary("testable", { answer: answerOf(two) })).toBe(
      "testable: buildable, 120 lines, 2 file(s)",
    );
    const none = answerOf(leaf({ files: undefined }));
    expect(candidateSummary("testable", { answer: none })).toBe(
      "testable: buildable, 30 lines, 0 file(s)",
    );
  });

  it("says existing software for a leaf that is pinned, not built", () => {
    const source = {
      kind: "package",
      ecosystem: "npm",
      name: "left-pad",
      version: "1.3.0",
    };
    const pinned = leaf({ files: undefined, existing: { source } });
    expect(candidateSummary("reuse", { answer: answerOf(pinned) })).toBe(
      "reuse: existing software",
    );
  });

  it("names an atomic fact, and the constraint of a blocked node", () => {
    const fact = {
      kind: "atomic_fact",
      statement: "It already holds.",
      sources: knowledge.sources,
    };
    expect(candidateSummary("interfaces", { answer: answerOf(fact) })).toBe(
      "interfaces: atomic fact",
    );
    const blocked = { kind: "blocked", constraint: "No hardware to test on." };
    expect(candidateSummary("simplest", { answer: answerOf(blocked) })).toBe(
      "simplest: blocked: No hardware to test on.",
    );
  });

  it("says so when there is neither an answer nor a refusal", () => {
    expect(candidateSummary("reuse", {})).toBe("reuse: no answer");
  });

  it("keeps a summary on one line", () => {
    const refusal = "first line\n  second line\n";
    expect(candidateSummary("reuse", { refusal })).toBe(
      "reuse: refused: first line second line",
    );
  });

  it("cuts a summary to 300 characters and leaves one of exactly 300 alone", () => {
    const head = "simplest: refused: ";
    const long = candidateSummary("simplest", { refusal: "x".repeat(400) });
    expect(long).toBe(`${head}${"x".repeat(299 - head.length)}…`);
    expect(long).toHaveLength(300);
    const exact = "x".repeat(300 - head.length);
    expect(candidateSummary("simplest", { refusal: exact })).toBe(
      `${head}${exact}`,
    );
  });

  it("does not cut inside a surrogate pair", () => {
    const head = "simplest: refused: ";
    const filler = "x".repeat(298 - head.length);
    const refusal = `${filler}\u{1F600}${"y".repeat(10)}`;
    const summary = candidateSummary("simplest", { refusal });
    expect(summary).toBe(`${head}${filler}…`);
  });
});

describe("judgeSection", () => {
  const candidates = [
    { angle: "simplest", answer: answerOf(leaf()) },
    { angle: "riskiest", answer: answerOf(split) },
    { angle: "reuse", answer: bareAnswerOf(leaf({ estimated_loc: 12 })) },
  ];
  const text = judgeSection(candidates);
  const blocks = [...text.matchAll(/```json\n(.*)\n```/gu)].map(
    (match) => match[1] ?? "",
  );

  it("opens with the task and counts the planners", () => {
    expect(
      text.startsWith(
        "## Candidate decisions\n\n3 planners answered this brief independently, each from a different angle.",
      ),
    ).toBe(true);
    expect(text).toContain("Every candidate below passed the rules of IA.");
    expect(text).toContain("merge them into one better decision");
    expect(text).toContain("knowledge and one decision");
    expect(text).toContain("existing software where it fits");
  });

  it("lists every candidate with its angle, in order", () => {
    const lines = text.split("\n");
    expect(lines.filter((line) => line.startsWith("### "))).toEqual([
      "### Candidate 1 (simplest)",
      "### Candidate 2 (riskiest)",
      "### Candidate 3 (reuse)",
    ]);
  });

  it("gives each answer as one line of JSON that parses back to the answer", () => {
    expect(blocks).toHaveLength(3);
    const back = blocks.map((block) => {
      const result = parsePlanAnswer(block);
      return result.ok ? result.value : result.error;
    });
    expect(back).toEqual(candidates.map((candidate) => candidate.answer));
  });

  it("puts knowledge first and leaves it out of an answer that carries none", () => {
    expect(blocks[0]?.startsWith('{"knowledge":{')).toBe(true);
    expect(blocks[2]?.startsWith('{"decision":{')).toBe(true);
  });

  it("is only the heading and the task without candidates", () => {
    expect(judgeSection([]).split("\n\n")).toHaveLength(2);
  });

  it("escapes backticks so an answer's own fence cannot close the block", () => {
    const coded = answerOf({ ...split, glue: "```c\njoin()\n```" });
    const section = judgeSection([{ angle: "simplest", answer: coded }]);
    const fenced = [...section.matchAll(/```json\n(.*)\n```/gu)].map(
      (match) => match[1] ?? "",
    );
    expect(fenced).toHaveLength(1);
    const block = fenced[0] ?? "";
    expect(block).not.toContain("`");
    const back = parsePlanAnswer(block);
    expect(back.ok ? back.value : back.error).toEqual(coded);
  });
});
