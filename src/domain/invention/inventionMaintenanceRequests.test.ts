import { describe, expect, it } from "vitest";
import {
  extendInventionTreeInputSchema,
  reverifyInventionInputSchema,
  verifyInventionInputSchema,
  adoptInventionInputSchema,
  configureInventionInputSchema,
} from "./inventionMaintenanceRequests.js";
import { surveyInventionTestsInputSchema } from "./inventionSurveyRequests.js";

const workspace = "/work/space";

describe("extendInventionTreeInputSchema", () => {
  it("takes 1 to 64 workspace-relative files and previews by default", () => {
    const parsed = extendInventionTreeInputSchema.parse({
      workspace,
      files: ["src/a.ts"],
    });
    expect(parsed).toEqual({ workspace, files: ["src/a.ts"], apply: false });
    expect(
      extendInventionTreeInputSchema.safeParse({ workspace, files: [] })
        .success,
    ).toBe(false);
    const many = Array.from({ length: 64 }, (_, i) => `f${i}.ts`);
    expect(
      extendInventionTreeInputSchema.safeParse({ workspace, files: many })
        .success,
    ).toBe(true);
    expect(
      extendInventionTreeInputSchema.safeParse({
        workspace,
        files: [...many, "x.ts"],
      }).success,
    ).toBe(false);
  });
});

describe("reverifyInventionInputSchema", () => {
  it("defaults to 50 rebuilds without red checks and bounds the limit", () => {
    expect(reverifyInventionInputSchema.parse({ workspace })).toEqual({
      workspace,
      limit: 50,
      require_red: false,
      timeout_ms: 300_000,
      concurrency: 1,
      include_unbuilt: false,
      keep_going: false,
    });
    for (const [concurrency, ok] of [
      [1, true],
      [8, true],
      [0, false],
      [9, false],
    ] as const)
      expect(
        reverifyInventionInputSchema.safeParse({ workspace, concurrency })
          .success,
      ).toBe(ok);
    for (const [limit, ok] of [
      [1, true],
      [500, true],
      [0, false],
      [501, false],
    ] as const)
      expect(
        reverifyInventionInputSchema.safeParse({ workspace, limit }).success,
      ).toBe(ok);
  });
});

describe("surveyInventionTestsInputSchema", () => {
  it("defaults to a 0.6 score over 6 mutants in place", () => {
    expect(surveyInventionTestsInputSchema.parse({ workspace })).toEqual({
      workspace,
      min_score: 0.6,
      max_mutants: 6,
      isolate: false,
      resume: false,
      concurrency: 1,
    });
    for (const [concurrency, ok] of [
      [1, true],
      [3, true],
      [0, false],
      [4, false],
    ] as const)
      expect(
        surveyInventionTestsInputSchema.safeParse({ workspace, concurrency })
          .success,
      ).toBe(ok);
    for (const [max_mutants, ok] of [
      [1, true],
      [20, true],
      [0, false],
      [21, false],
    ] as const)
      expect(
        surveyInventionTestsInputSchema.safeParse({ workspace, max_mutants })
          .success,
      ).toBe(ok);
    expect(
      surveyInventionTestsInputSchema.safeParse({
        workspace,
        node_ids: ["1.1"],
        min_score: 1.5,
      }).success,
    ).toBe(false);
  });
});

describe("verifyInventionInputSchema", () => {
  it("accepts an explicit completeness opt-in", () => {
    expect(
      verifyInventionInputSchema.parse({ workspace, completeness: true })
        .completeness,
    ).toBe(true);
    expect(
      verifyInventionInputSchema.safeParse({ workspace, completeness: "yes" })
        .success,
    ).toBe(false);
  });
  it("takes a workspace and a json or junit report", () => {
    expect(verifyInventionInputSchema.parse({ workspace })).toEqual({
      workspace,
      report: "json",
      whole_suite: false,
    });
    expect(
      verifyInventionInputSchema.parse({ workspace, whole_suite: true })
        .whole_suite,
    ).toBe(true);
    expect(
      verifyInventionInputSchema.safeParse({ workspace, report: "xml" })
        .success,
    ).toBe(false);
    expect(
      verifyInventionInputSchema.safeParse({ workspace, extra: 1 }).success,
    ).toBe(false);
  });
});

describe("v4 additions to existing requests and results", () => {
  it("gather takes exactly one of target, evidence_bundle and source", async () => {
    const { gatherInventionKnowledgeInputSchema } =
      await import("./inventionAgentRequests.js");
    const base = { workspace, node_id: "1" };
    expect(
      gatherInventionKnowledgeInputSchema.safeParse({
        ...base,
        source: "src/a.ts",
      }).success,
    ).toBe(true);
    expect(
      gatherInventionKnowledgeInputSchema.safeParse({
        ...base,
        source: "src/a.ts",
        target: "/x.zip",
      }).success,
    ).toBe(false);
    expect(gatherInventionKnowledgeInputSchema.safeParse(base).success).toBe(
      false,
    );
  });

  it("submit accepts isolate and results carry the v4 fields", async () => {
    const { submitInventionBuildInputSchema } =
      await import("./inventionBuildRequests.js");
    const parsed = submitInventionBuildInputSchema.parse({
      workspace,
      node_id: "1",
      files: ["a.ts"],
      test_command: ["node", "a.test.mjs"],
      isolate: true,
    });
    expect(parsed.isolate).toBe(true);
    const { inventionResultSchema } = await import("./inventionResults.js");
    const fields = inventionResultSchema.shape;
    for (const key of [
      "placements",
      "rebuilt",
      "remaining",
      "survey",
      "briefs",
      "verification",
    ])
      expect(Object.hasOwn(fields, key)).toBe(true);
    expect(
      fields.verification.safeParse({ ok: false, problems: ["x"] }).success,
    ).toBe(true);
    expect(
      fields.placements.safeParse([
        {
          path: "a.ts",
          anchor: "1.1",
          side: "sideways",
          leaf_id: "1.1.2",
          title: "A",
          goal: "g",
          depends_on: [],
        },
      ]).success,
    ).toBe(false);
  });
});

describe("maintenance request limits", () => {
  it("bounds each extend path to 1024 characters", () => {
    const at = "a".repeat(1021) + ".ts";
    expect(
      extendInventionTreeInputSchema.safeParse({ workspace, files: [at] })
        .success,
    ).toBe(true);
    expect(
      extendInventionTreeInputSchema.safeParse({ workspace, files: [`b${at}`] })
        .success,
    ).toBe(false);
  });

  it("bounds the reverify timeout from 1000 to 3600000 milliseconds", () => {
    for (const [timeout_ms, ok] of [
      [1000, true],
      [999, false],
      [3_600_000, true],
      [3_600_001, false],
    ] as const)
      expect(
        reverifyInventionInputSchema.safeParse({ workspace, timeout_ms })
          .success,
      ).toBe(ok);
  });

  it("bounds the survey score from 0 to 1", () => {
    for (const [min_score, ok] of [
      [0, true],
      [-0.01, false],
      [1, true],
    ] as const)
      expect(
        surveyInventionTestsInputSchema.safeParse({ workspace, min_score })
          .success,
      ).toBe(ok);
  });
});

describe("survey ignore", () => {
  it("takes the same bounded ignore list", () => {
    const entry = { file: "a.ts", line: 2, operator: "if-negate", reason: "r" };
    const parse = (ignore: unknown) =>
      surveyInventionTestsInputSchema.safeParse({
        workspace,
        ignore,
      });
    expect(parse([entry]).success).toBe(true);
    expect(parse(Array.from({ length: 65 }, () => entry)).success).toBe(false);
    expect(parse([{ ...entry, reason: "" }]).success).toBe(false);
  });
});

describe("adoptInventionInputSchema", () => {
  it("previews by default, builds when applied, and bounds files and concurrency", () => {
    expect(
      adoptInventionInputSchema.parse({ workspace, files: ["src/a.ts"] }),
    ).toEqual({
      workspace,
      files: ["src/a.ts"],
      apply: false,
      build: true,
      require_red: false,
      concurrency: 1,
    });
    expect(
      adoptInventionInputSchema.safeParse({ workspace, files: [] }).success,
    ).toBe(false);
    expect(
      adoptInventionInputSchema.safeParse({
        workspace,
        files: ["a.ts"],
        concurrency: 9,
      }).success,
    ).toBe(false);
  });
});

describe("minimum lengths and counts", () => {
  const files = ["a.ts"];
  const builder = { preset: "claude" as const };
  const adopts = (extra: object) =>
    adoptInventionInputSchema.safeParse({ workspace, files, ...extra }).success;
  const configures = (extra: object) =>
    configureInventionInputSchema.safeParse({
      workspace,
      builder: { ...builder, ...extra },
    }).success;

  it("accepts a one character adopt name and goal and refuses an empty one", () => {
    expect(adopts({ name: "n" })).toBe(true);
    expect(adopts({ name: "" })).toBe(false);
    expect(adopts({ goal: "g" })).toBe(true);
    expect(adopts({ goal: "" })).toBe(false);
  });

  it("bounds small_model to 1 through 64 characters", () => {
    expect(configures({ small_model: "m" })).toBe(true);
    expect(configures({ small_model: "m".repeat(64) })).toBe(true);
    expect(configures({ small_model: "" })).toBe(false);
    expect(configures({ small_model: "m".repeat(65) })).toBe(false);
  });

  it("bounds attempts to 1 through 3", () => {
    expect(configures({ attempts: 1 })).toBe(true);
    expect(configures({ attempts: 3 })).toBe(true);
    expect(configures({ attempts: 0 })).toBe(false);
    expect(configures({ attempts: 4 })).toBe(false);
  });

  it("bounds small_loc from 1", () => {
    expect(configures({ small_loc: 1 })).toBe(true);
    expect(configures({ small_loc: 0 })).toBe(false);
  });

  it("bounds an adopted path at 1024 characters", () => {
    expect(adopts({ files: ["a".repeat(1024)] })).toBe(true);
    expect(adopts({ files: ["a".repeat(1025)] })).toBe(false);
  });

  it("accepts a one character batch argument and refuses an empty one", () => {
    const batch = (args: string[]) =>
      configureInventionInputSchema.safeParse({
        workspace,
        test_runner: {
          command: ["npx", "vitest", "run"],
          batch: { args, format: "junit" },
        },
      }).success;
    expect(batch(["a"])).toBe(true);
    expect(batch([""])).toBe(false);
  });
});
