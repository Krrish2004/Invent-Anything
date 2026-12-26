import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  applyRefutation,
  blockedMessage,
  blockersOf,
  parseReviewAnswer,
  reviewAnswerJsonSchema,
  reviewFindingSchema,
  reviewLimitations,
  withLens,
  type LensFinding,
  type ReviewFinding,
} from "./inventionReview.js";

type Json = Record<string, any>;

const full: ReviewFinding = {
  severity: "blocker",
  summary: "add() returns a string.",
  evidence: "Interface: add(a, b): number. src/add.ts:3 returns a string.",
  file: "src/add.ts",
  line: 3,
  claim: 1,
};
const minimal: ReviewFinding = {
  severity: "minor",
  summary: "The helper could be shorter.",
  evidence: "src/add.ts:9 repeats the check of line 4.",
};

const found = (
  severity: ReviewFinding["severity"],
  summary: string,
  extra: Partial<LensFinding> = {},
): LensFinding => ({
  lens: "contract",
  severity,
  summary,
  evidence: `Evidence of ${summary}`,
  ...extra,
});

const upheld = (claim?: number): ReviewFinding => ({
  severity: "blocker",
  summary: "It stands.",
  evidence: "I read the lines.",
  ...(claim !== undefined && { claim }),
});

describe("reviewAnswerJsonSchema", () => {
  const schema = reviewAnswerJsonSchema() as Json;
  const finding = schema.properties.findings.items as Json;
  const text = JSON.stringify(schema);

  it("is JSON that round-trips and requires findings", () => {
    expect(JSON.parse(text)).toEqual(schema);
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["findings"]);
    expect(schema.properties.findings.type).toBe("array");
    expect(schema.properties.findings.maxItems).toBe(20);
  });

  it("requires severity, summary and evidence of a finding", () => {
    expect(finding.type).toBe("object");
    expect(finding.required).toEqual(["severity", "summary", "evidence"]);
    expect(Object.keys(finding.properties)).toEqual([
      "severity",
      "summary",
      "evidence",
      "file",
      "line",
      "claim",
    ]);
  });

  it("carries the limits of every field of a finding", () => {
    const fields = finding.properties;
    expect(fields.severity.enum).toEqual(["blocker", "major", "minor"]);
    expect(fields.summary).toMatchObject({ minLength: 1, maxLength: 400 });
    expect(fields.evidence).toMatchObject({ minLength: 1, maxLength: 1000 });
    expect(fields.file).toMatchObject({ minLength: 1, maxLength: 1024 });
    expect(fields.line).toMatchObject({ type: "integer", minimum: 1 });
    expect(fields.claim).toMatchObject({ type: "integer", minimum: 1 });
  });

  it("describes every field for the model", () => {
    expect(schema.properties.findings.description).toContain("Most severe");
    for (const field of Object.values<Json>(finding.properties))
      expect(field.description).toEqual(expect.any(String));
    expect(finding.properties.severity.description).toContain("blocker:");
    expect(finding.properties.claim.description).toContain("Refutation only");
  });

  it("closes every object and stays free of $schema, pattern and oneOf", () => {
    expect(text.split('"type":"object"')).toHaveLength(3);
    expect(text.split('"additionalProperties":false')).toHaveLength(3);
    expect(text).not.toContain("$schema");
    expect(text).not.toContain('"pattern"');
    expect(text).not.toContain("oneOf");
  });
});

describe("parseReviewAnswer", () => {
  const refusal = (answer: unknown): string => {
    const parsed = parseReviewAnswer(JSON.stringify(answer));
    return parsed.ok ? "" : parsed.error;
  };

  it("parses a full and a minimal finding", () => {
    const answer = { findings: [full, minimal] };
    expect(parseReviewAnswer(JSON.stringify(answer))).toEqual({
      ok: true,
      value: answer,
    });
  });

  it("parses an empty list and an answer inside a fenced block", () => {
    const fence = "```";
    const fenced = `Done.\n${fence}json\n{"findings":[]}\n${fence}`;
    const nothing = { ok: true, value: { findings: [] } };
    expect(parseReviewAnswer('{"findings":[]}')).toEqual(nothing);
    expect(parseReviewAnswer(fenced)).toEqual(nothing);
  });

  it("refuses text without JSON and JSON that is not an object", () => {
    expect(parseReviewAnswer("No findings.")).toEqual({
      ok: false,
      error: "The answer is not valid JSON.",
    });
    expect(parseReviewAnswer("[]")).toEqual({
      ok: false,
      error: "The answer must be a JSON object.",
    });
  });

  it("refuses an unknown key with its path", () => {
    const extra = refusal({ findings: [minimal, { ...minimal, fix: "x" }] });
    expect(extra).toMatch(/^findings\.1: \S/u);
    expect(extra).toContain("fix");
    expect(refusal({ findings: [], verdict: "pass" })).toContain("verdict");
  });

  it("refuses a bad severity and bad bounds with their paths", () => {
    const refusalOf = (change: object): string =>
      refusal({ findings: [{ ...minimal, ...change }] });
    expect(refusalOf({ severity: "critical" })).toMatch(
      /^findings\.0\.severity: \S/u,
    );
    expect(refusalOf({ line: 0 })).toMatch(/^findings\.0\.line: \S/u);
    expect(refusalOf({ summary: "" })).toMatch(/^findings\.0\.summary: \S/u);
    expect(refusal({})).toMatch(/^findings: \S/u);
    const many = Array.from({ length: 21 }, () => minimal);
    expect(refusal({ findings: many })).toMatch(/^findings: \S/u);
  });

  it("refuses null in an optional field", () => {
    const answer = { findings: [{ ...minimal, file: null }] };
    expect(refusal(answer)).toMatch(/^findings\.0\.file: \S/u);
  });

  it("lets another schema extend a finding with its lens", () => {
    const tagged = reviewFindingSchema.extend({ lens: z.string().min(1) });
    expect(tagged.safeParse({ ...minimal, lens: "facts" }).success).toBe(true);
    expect(tagged.safeParse(minimal).success).toBe(false);
  });
});

describe("withLens and blockersOf", () => {
  it("tags every finding with the lens and keeps its fields", () => {
    expect(withLens("facts", [full, minimal])).toEqual([
      { ...full, lens: "facts" },
      { ...minimal, lens: "facts" },
    ]);
    expect(withLens("facts", [])).toEqual([]);
  });

  it("keeps only the blockers, in order", () => {
    const findings = [
      found("major", "a"),
      found("blocker", "b"),
      found("minor", "c"),
      found("blocker", "d"),
    ];
    const summaries = blockersOf(findings).map((entry) => entry.summary);
    expect(summaries).toEqual(["b", "d"]);
    expect(blockersOf([found("major", "a")])).toEqual([]);
  });
});

describe("applyRefutation", () => {
  const findings = [
    found("blocker", "first", { file: "src/a.ts", line: 2 }),
    found("major", "between"),
    found("blocker", "second", { lens: "coverage" }),
    found("minor", "last"),
  ];
  const severities = (result: readonly LensFinding[]): string[] =>
    result.map((entry) => entry.severity);
  const after = (...claims: (number | undefined)[]): string[] =>
    severities(applyRefutation(findings, claims.map(upheld)));

  it("keeps every blocker that is upheld", () => {
    const result = applyRefutation(findings, [upheld(2), upheld(1)]);
    expect(result).toEqual(findings);
  });

  it("turns every blocker into a major when none is upheld", () => {
    const result = applyRefutation(findings, []);
    expect(severities(result)).toEqual(["major", "major", "major", "minor"]);
    expect(result[0]).toEqual({ ...findings[0], severity: "major" });
    expect(result[2]).toEqual({ ...findings[2], severity: "major" });
    expect(result[1]).toBe(findings[1]);
  });

  it("leaves the given findings as they were", () => {
    applyRefutation(findings, []);
    expect(blockersOf(findings)).toHaveLength(2);
  });

  it("keeps only the upheld one of two, by its claim number", () => {
    expect(after(2)).toEqual(["major", "major", "blocker", "minor"]);
    expect(after(1)).toEqual(["blocker", "major", "major", "minor"]);
  });

  it("ignores an upheld entry without a claim or with an unknown one", () => {
    expect(after(undefined)).toEqual(["major", "major", "major", "minor"]);
    expect(after(3, 0)).toEqual(["major", "major", "major", "minor"]);
    expect(after(undefined, 2, 7)).toEqual([
      "major",
      "major",
      "blocker",
      "minor",
    ]);
  });

  it("ignores an upheld entry that is not a blocker", () => {
    const weak: ReviewFinding = { ...upheld(1), severity: "major" };
    const result = applyRefutation(findings, [weak]);
    expect(severities(result)).toEqual(["major", "major", "major", "minor"]);
  });
});

describe("blockedMessage", () => {
  const first = "The review panel blocked this build:";
  const last =
    "Fix each point, or show in code or in a test why it does not apply.";
  const placed = found("blocker", "add() returns a string.", {
    evidence: "Interface: add(a, b): number. src/add.ts:3 returns a string.",
    file: "src/add.ts",
    line: 3,
  });
  const bare = found("blocker", "The overflow case has no test.", {
    lens: "coverage",
    evidence: "Test plan: overflow is refused. No test passes 2 ** 53.",
  });

  it("lists each blocker between the first and the last line", () => {
    expect(blockedMessage([placed, bare]).split("\n")).toEqual([
      first,
      "- [contract] add() returns a string. (src/add.ts:3) Evidence: Interface: add(a, b): number. src/add.ts:3 returns a string.",
      "- [coverage] The overflow case has no test. Evidence: Test plan: overflow is refused. No test passes 2 ** 53.",
      last,
    ]);
  });

  it("names a file without a line, and no line without a file", () => {
    const fileOnly = found("blocker", "s", { file: "src/a.c" });
    const lineOnly = found("blocker", "s", { line: 7 });
    expect(blockedMessage([fileOnly])).toContain("- [contract] s (src/a.c) ");
    expect(blockedMessage([lineOnly])).toContain("- [contract] s Evidence: ");
  });

  it("cuts the evidence to 300 characters and keeps each blocker on a line", () => {
    const long = found("blocker", "two\nlines", {
      evidence: `first\n${"e".repeat(1000)}`,
    });
    expect(blockedMessage([long]).split("\n")).toEqual([
      first,
      `- [contract] two lines Evidence: first ${"e".repeat(293)}…`,
      last,
    ]);
  });

  it("cuts the whole text to 3000 characters and keeps the last line", () => {
    const evidence = "e".repeat(1000);
    const many = Array.from({ length: 12 }, (_, index) =>
      found("blocker", `${index} ${"s".repeat(390)}`, { evidence }),
    );
    const message = blockedMessage(many);
    const lines = message.split("\n");
    expect(message).toHaveLength(3000);
    expect(lines[0]).toBe(first);
    expect(lines.at(-2)?.endsWith("…")).toBe(true);
    expect(lines.at(-1)).toBe(last);
  });
});

describe("reviewLimitations", () => {
  it("lists blockers, then majors, then minors, each in the given order", () => {
    const findings = [
      found("minor", "m1"),
      found("blocker", "b1", { lens: "coverage", file: "t/a.c", line: 9 }),
      found("major", "j1", { lens: "interfaces", file: "src/a.c" }),
      found("blocker", "b2"),
      found("major", "j2", { lens: "facts", line: 4 }),
    ];
    expect(reviewLimitations("1.2", findings)).toEqual([
      "Node 1.2 review (unresolved blocker, coverage): b1 (t/a.c:9)",
      "Node 1.2 review (unresolved blocker, contract): b2",
      "Node 1.2 review (major, interfaces): j1 (src/a.c)",
      "Node 1.2 review (major, facts): j2",
      "Node 1.2 review (minor, contract): m1",
    ]);
  });

  it("gives no line without findings and one line for a summary of two", () => {
    expect(reviewLimitations("1", [])).toEqual([]);
    const lines = reviewLimitations("1", [found("minor", "a\n  b")]);
    expect(lines).toEqual(["Node 1 review (minor, contract): a b"]);
  });
});
