import { describe, expect, it } from "vitest";
import { parsePlanAnswer } from "./inventionPlanAnswer.js";

const knowledge = {
  what_it_is: "a thing",
  what_it_does: "does it",
  sources: [{ basis: "derived", reference: "reasoning" }],
};
const buildable = {
  kind: "buildable",
  interface: "f()",
  approach: "a",
  test_plan: "t",
  estimated_loc: 30,
  depends_on: [],
  files: ["src/f.ts"],
};
const answer = { knowledge, decision: buildable };
const json = JSON.stringify(answer);

describe("parsePlanAnswer", () => {
  it("accepts raw JSON", () => {
    const parsed = parsePlanAnswer(json);
    expect(parsed.ok && parsed.value.decision.kind).toBe("buildable");
    expect(parsed.ok && parsed.value.knowledge?.what_it_is).toBe("a thing");
  });

  it("accepts JSON in a fenced block with prose around it", () => {
    const parsed = parsePlanAnswer(
      `Here you go:\n\`\`\`json\n${json}\n\`\`\`\nDone.`,
    );
    expect(parsed.ok).toBe(true);
  });

  it("accepts JSON with surrounding prose and no fence", () => {
    expect(parsePlanAnswer(`Answer: ${json} thanks`).ok).toBe(true);
  });

  it("accepts the claude envelope with a result string", () => {
    const envelope = JSON.stringify({ type: "result", result: json });
    expect(parsePlanAnswer(envelope).ok).toBe(true);
    const fenced = JSON.stringify({ result: `\`\`\`json\n${json}\n\`\`\`` });
    expect(parsePlanAnswer(fenced).ok).toBe(true);
  });

  it("prefers structured_output in the envelope", () => {
    const envelope = JSON.stringify({
      result: "ignored prose",
      structured_output: answer,
    });
    const parsed = parsePlanAnswer(envelope);
    expect(parsed.ok && parsed.value.decision.kind).toBe("buildable");
  });

  it("reports an envelope error", () => {
    const parsed = parsePlanAnswer(
      JSON.stringify({ is_error: true, result: "rate limited" }),
    );
    expect(!parsed.ok && parsed.error).toContain("rate limited");
  });

  it("allows an answer without knowledge", () => {
    const parsed = parsePlanAnswer(JSON.stringify({ decision: buildable }));
    expect(parsed.ok && parsed.value.knowledge).toBeUndefined();
  });

  it("refuses invalid JSON", () => {
    const parsed = parsePlanAnswer("not json at all");
    expect(!parsed.ok && parsed.error).toBe("The answer is not valid JSON.");
  });

  it("names the path of a schema error", () => {
    const bad = { knowledge, decision: { ...buildable, estimated_loc: 500 } };
    const parsed = parsePlanAnswer(JSON.stringify(bad));
    expect(!parsed.ok && parsed.error).toContain("decision.estimated_loc");
    const noSources = {
      knowledge: { ...knowledge, sources: [] },
      decision: buildable,
    };
    const second = parsePlanAnswer(JSON.stringify(noSources));
    expect(!second.ok && second.error).toContain("knowledge.sources");
  });

  it("refuses a split with three children", () => {
    const child = { title: "c", goal: "g" };
    const split = {
      kind: "split",
      glue: "join",
      children: [child, child, child],
    };
    const parsed = parsePlanAnswer(
      JSON.stringify({ knowledge, decision: split }),
    );
    expect(!parsed.ok && parsed.error).toContain("decision.children");
  });

  it("refuses decisions a planner may not make and unknown fields", () => {
    const reopen = parsePlanAnswer(
      JSON.stringify({ knowledge, decision: { kind: "reopen" } }),
    );
    expect(!reopen.ok && reopen.error).toContain("not allowed");
    const extra = parsePlanAnswer(JSON.stringify({ ...answer, note: "x" }));
    expect(!extra.ok && extra.error).toContain("note");
  });
});
