import { describe, expect, it } from "vitest";
import { reverifyInventionInputSchema } from "./inventionMaintenanceRequests.js";
import { surveyInventionTestsInputSchema } from "./inventionSurveyRequests.js";

const workspace = "/work/space";
const schemas = [
  ["survey", surveyInventionTestsInputSchema],
  ["reverify", reverifyInventionInputSchema],
] as const;

describe("changed_since", () => {
  for (const [name, schema] of schemas) {
    it(`${name} accepts hashes, branches and relative refs`, () => {
      for (const ref of [
        "a",
        "34a27ab34",
        "HEAD~3",
        "main",
        "origin/main",
        "v1.2^",
      ])
        expect(schema.parse({ workspace, changed_since: ref })).toMatchObject({
          changed_since: ref,
        });
    });

    it(`${name} leaves it out by default`, () => {
      expect(schema.parse({ workspace })).not.toHaveProperty("changed_since");
    });

    it(`${name} refuses refs that could become git options or break argv`, () => {
      for (const ref of [
        "--output=x",
        "-p",
        "a b",
        "a\tb",
        "a\nb",
        "a\u0000b",
        "a;b",
        "",
        "a".repeat(201),
      ])
        expect(
          schema.safeParse({ workspace, changed_since: ref }).success,
          JSON.stringify(ref),
        ).toBe(false);
    });
  }
});
