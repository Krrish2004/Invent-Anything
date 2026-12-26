import { describe, expect, it } from "vitest";
import {
  completenessAnswerJsonSchema,
  parseCompletenessAnswer,
} from "./inventionCompletenessAnswer.js";

type Json = Record<string, any>;

const covered = {
  id: 1,
  covered: true,
  nodes: ["1.1", "1.2.1"],
  tests: ["tests/add.test.ts", "make test"],
};
const gap = {
  id: 2,
  covered: false,
  nodes: [],
  tests: [],
  note: "No node reads the config file.",
};

describe("completenessAnswerJsonSchema", () => {
  const schema = completenessAnswerJsonSchema() as Json;
  const entry = schema.properties.requirements.items as Json;
  const text = JSON.stringify(schema);

  it("is JSON that round-trips and requires requirements", () => {
    expect(JSON.parse(text)).toEqual(schema);
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["requirements"]);
    expect(schema.properties.requirements.type).toBe("array");
    expect(schema.properties.requirements.maxItems).toBe(64);
  });

  it("requires id, covered, nodes and tests of an entry", () => {
    expect(entry.type).toBe("object");
    expect(entry.required).toEqual(["id", "covered", "nodes", "tests"]);
    expect(Object.keys(entry.properties)).toEqual([
      "id",
      "covered",
      "nodes",
      "tests",
      "note",
    ]);
  });

  it("carries the limits of every field of an entry", () => {
    const { id, nodes, tests, note } = entry.properties;
    expect(id).toMatchObject({ type: "integer", minimum: 1 });
    expect(entry.properties.covered.type).toBe("boolean");
    expect(nodes).toMatchObject({ type: "array", maxItems: 16 });
    expect(nodes.items).toEqual({ type: "string", maxLength: 64 });
    expect(tests).toMatchObject({ type: "array", maxItems: 16 });
    expect(tests.items).toEqual({ type: "string", maxLength: 1024 });
    expect(note).toMatchObject({ type: "string", maxLength: 400 });
  });

  it("describes every field for the model", () => {
    for (const field of Object.values<Json>(entry.properties))
      expect(field.description).toEqual(expect.any(String));
    expect(entry.properties.covered.description).toContain("True only when");
    expect(schema.properties.requirements.description).toContain("One entry");
  });

  it("closes every object and stays free of $schema, pattern and oneOf", () => {
    expect(text.split('"type":"object"')).toHaveLength(3);
    expect(text.split('"additionalProperties":false')).toHaveLength(3);
    expect(text).not.toContain("$schema");
    expect(text).not.toContain('"pattern"');
    expect(text).not.toContain("oneOf");
  });
});

describe("parseCompletenessAnswer", () => {
  const refusal = (answer: unknown): string => {
    const parsed = parseCompletenessAnswer(JSON.stringify(answer));
    return parsed.ok ? "" : parsed.error;
  };
  const refusalOf = (change: object): string =>
    refusal({ requirements: [covered, { ...gap, ...change }] });

  it("parses a covered entry and an uncovered one with its note", () => {
    const answer = { requirements: [covered, gap] };
    expect(parseCompletenessAnswer(JSON.stringify(answer))).toEqual({
      ok: true,
      value: answer,
    });
  });

  it("parses an empty map and an answer inside prose", () => {
    const nothing = { ok: true, value: { requirements: [] } };
    expect(parseCompletenessAnswer('{"requirements":[]}')).toEqual(nothing);
    const prose = 'Here is the map: {"requirements":[]} Done.';
    expect(parseCompletenessAnswer(prose)).toEqual(nothing);
  });

  it("refuses text without JSON and JSON that is not an object", () => {
    expect(parseCompletenessAnswer("Everything is covered.")).toEqual({
      ok: false,
      error: "The answer is not valid JSON.",
    });
    expect(parseCompletenessAnswer("[1]")).toEqual({
      ok: false,
      error: "The answer must be a JSON object.",
    });
  });

  it("refuses an unknown key and a missing field with the path", () => {
    const extra = refusalOf({ verdict: "gap" });
    expect(extra).toMatch(/^requirements\.1: \S/u);
    expect(extra).toContain("verdict");
    expect(refusal({ requirements: [{ id: 1, covered: true }] })).toMatch(
      /^requirements\.0\.nodes: \S/u,
    );
    expect(refusal({})).toMatch(/^requirements: \S/u);
  });

  it("refuses values outside the bounds with the path", () => {
    expect(refusalOf({ id: 0 })).toMatch(/^requirements\.1\.id: \S/u);
    expect(refusalOf({ covered: "yes" })).toMatch(
      /^requirements\.1\.covered: \S/u,
    );
    expect(refusalOf({ nodes: ["n".repeat(65)] })).toMatch(
      /^requirements\.1\.nodes\.0: \S/u,
    );
    const tests = Array.from({ length: 17 }, () => "make test");
    expect(refusalOf({ tests })).toMatch(/^requirements\.1\.tests: \S/u);
    expect(refusalOf({ note: "n".repeat(401) })).toMatch(
      /^requirements\.1\.note: \S/u,
    );
    const many = Array.from({ length: 65 }, () => covered);
    expect(refusal({ requirements: many })).toMatch(/^requirements: \S/u);
  });

  it("refuses null in the optional note", () => {
    expect(refusalOf({ note: null })).toMatch(/^requirements\.1\.note: \S/u);
  });
});
