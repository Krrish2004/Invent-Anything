import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  hardenInventionInputSchema,
  surveyRequestOf,
  type HardenInventionInput,
} from "./inventionHardenRequests.js";
import { surveyInventionTestsInputSchema } from "./inventionSurveyRequests.js";

const workspace = "/work/space";
const ignored = {
  file: "src/a.ts",
  line: 3,
  operator: "<-><=",
  reason: "equivalent: the loop never reaches the bound",
};

const parse = (extra: object = {}): HardenInventionInput =>
  hardenInventionInputSchema.parse({ workspace, ...extra });
const accepts = (extra: object): boolean =>
  hardenInventionInputSchema.safeParse({ workspace, ...extra }).success;

describe("hardenInventionInputSchema", () => {
  it("defaults to every built leaf, four rounds and a resumed survey", () => {
    expect(parse()).toStrictEqual({
      workspace,
      min_score: 0.6,
      max_mutants: 6,
      isolate: false,
      concurrency: 1,
      resume: true,
      max_rounds: 4,
    });
  });

  it("bounds max_rounds to 1..10 and max_usd to above 0 and at most 10000", () => {
    expect(accepts({ max_rounds: 1 })).toBe(true);
    expect(accepts({ max_rounds: 10 })).toBe(true);
    expect(accepts({ max_rounds: 0 })).toBe(false);
    expect(accepts({ max_rounds: 11 })).toBe(false);
    expect(accepts({ max_rounds: 1.5 })).toBe(false);
    expect(accepts({ max_usd: 0.01 })).toBe(true);
    expect(accepts({ max_usd: 10_000 })).toBe(true);
    expect(accepts({ max_usd: 0 })).toBe(false);
    expect(accepts({ max_usd: 10_000.5 })).toBe(false);
  });

  it("bounds the survey knobs as the survey tool does", () => {
    expect(accepts({ min_score: 0 })).toBe(true);
    expect(accepts({ min_score: 1 })).toBe(true);
    expect(accepts({ min_score: -0.1 })).toBe(false);
    expect(accepts({ min_score: 1.1 })).toBe(false);
    expect(accepts({ max_mutants: 1 })).toBe(true);
    expect(accepts({ max_mutants: 20 })).toBe(true);
    expect(accepts({ max_mutants: 0 })).toBe(false);
    expect(accepts({ max_mutants: 21 })).toBe(false);
    expect(accepts({ concurrency: 3, isolate: true })).toBe(true);
    expect(accepts({ concurrency: 0 })).toBe(false);
    expect(accepts({ concurrency: 4 })).toBe(false);
  });

  it("bounds node_ids to 1..256 ids and ignore to 64 entries", () => {
    const ids = (n: number) => Array.from({ length: n }, () => "1.2");
    const ignores = (n: number) => Array.from({ length: n }, () => ignored);
    expect(accepts({ node_ids: ids(256) })).toBe(true);
    expect(accepts({ node_ids: ids(257) })).toBe(false);
    expect(accepts({ node_ids: [] })).toBe(false);
    expect(accepts({ node_ids: ["2"] })).toBe(false);
    expect(accepts({ ignore: ignores(64) })).toBe(true);
    expect(accepts({ ignore: ignores(65) })).toBe(false);
    expect(accepts({ ignore: [{ ...ignored, reason: "" }] })).toBe(false);
  });

  it("takes a git ref and refuses an option-like ref and an unknown key", () => {
    expect(parse({ changed_since: "HEAD~3" }).changed_since).toBe("HEAD~3");
    expect(accepts({ changed_since: "--upload-pack=x" })).toBe(false);
    expect(accepts({ rounds: 2 })).toBe(false);
    expect(hardenInventionInputSchema.safeParse({}).success).toBe(false);
  });

  it("takes min_score and isolate from the survey tool and warns that resume keeps journaled mutants", () => {
    const survey = surveyInventionTestsInputSchema.shape;
    const { min_score, isolate, resume } = hardenInventionInputSchema.shape;
    expect(min_score).toBe(survey.min_score);
    expect(isolate).toBe(survey.isolate);
    expect(resume.description).toContain(
      "pass false after raising max_mutants",
    );
  });

  it("describes every field and converts to a JSON schema", () => {
    const fields = Object.entries(hardenInventionInputSchema.shape);
    expect(fields).toHaveLength(11);
    for (const [name, field] of fields)
      expect(field.description, name).toMatch(/\S/u);
    expect(() => z.toJSONSchema(hardenInventionInputSchema)).not.toThrow();
  });
});

describe("surveyRequestOf", () => {
  const request = parse({
    node_ids: ["1.1", "1.2"],
    changed_since: "HEAD~1",
    min_score: 0.8,
    max_mutants: 9,
    isolate: true,
    concurrency: 2,
    resume: false,
    max_rounds: 3,
    max_usd: 5,
  });
  const knobs = {
    workspace,
    min_score: 0.8,
    max_mutants: 9,
    isolate: true,
    concurrency: 2,
  };

  it("surveys the request's own selection in a full round", () => {
    expect(surveyRequestOf(request, { resume: false })).toStrictEqual({
      ...knobs,
      node_ids: ["1.1", "1.2"],
      changed_since: "HEAD~1",
      resume: false,
    });
  });

  it("surveys only the given leaves in a follow-up round", () => {
    const followUp = surveyRequestOf(request, {
      node_ids: ["1.2"],
      resume: true,
    });
    expect(followUp).toStrictEqual({
      ...knobs,
      node_ids: ["1.2"],
      resume: true,
    });
    expect(followUp).not.toHaveProperty("changed_since");
  });

  it("surveys nothing, not every leaf, for an empty follow-up list", () => {
    const none = surveyRequestOf(parse(), { node_ids: [], resume: true });
    expect(none.node_ids).toEqual([]);
  });

  it("names no leaf and no ref when the request names none", () => {
    const whole = surveyRequestOf(parse(), {
      node_ids: undefined,
      resume: true,
    });
    expect(whole).not.toHaveProperty("node_ids");
    expect(whole).not.toHaveProperty("changed_since");
    expect(whole).not.toHaveProperty("ignore");
    expect(whole.resume).toBe(true);
  });

  it("passes the ignored mutants to every round and nothing of the loop", () => {
    const ignoring = parse({ ignore: [ignored], max_usd: 2 });
    const full = surveyRequestOf(ignoring, { resume: true });
    const followUp = surveyRequestOf(ignoring, {
      node_ids: ["1.1"],
      resume: true,
    });
    expect(full.ignore).toEqual([ignored]);
    expect(followUp.ignore).toEqual([ignored]);
    expect(full).not.toHaveProperty("max_rounds");
    expect(full).not.toHaveProperty("max_usd");
  });

  it("builds requests the survey tool accepts unchanged, at every bound", () => {
    const requests = [
      parse(),
      parse({ min_score: 0, max_mutants: 1, resume: false }),
      parse({
        node_ids: Array.from({ length: 256 }, () => "1.1"),
        changed_since: "HEAD~3",
        min_score: 1,
        max_mutants: 20,
        ignore: Array.from({ length: 64 }, () => ignored),
        isolate: true,
        concurrency: 3,
      }),
    ];
    for (const each of requests) {
      const built = surveyRequestOf(each, { resume: each.resume });
      const parsed = surveyInventionTestsInputSchema.parse(built);
      expect(parsed).toStrictEqual(built);
    }
  });
});
