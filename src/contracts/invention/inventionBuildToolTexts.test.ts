import { describe, expect, it } from "vitest";

import {
  INVENTION_NODE_LOC_LIMIT,
  INVENTION_NODE_LOC_SPILL_LIMIT,
} from "../../domain/invention/inventionLedger.js";
import {
  inspectInventionInputSchema,
  submitInventionBuildInputSchema,
} from "../../domain/invention/inventionRequests.js";
import {
  INSPECT_INVENTION_TEXT,
  SUBMIT_INVENTION_BUILD_TEXT,
} from "./inventionBuildToolTexts.js";

const cases = [
  [SUBMIT_INVENTION_BUILD_TEXT, submitInventionBuildInputSchema],
  [INSPECT_INVENTION_TEXT, inspectInventionInputSchema],
] as const;

describe("build tool texts", () => {
  describe.each(cases)("shared rules", (text, schema) => {
    it("has a description, and every example is a valid titled request", () => {
      expect(text.description.trim()).not.toBe("");
      expect(text.examples.length).toBeGreaterThan(0);
      for (const example of text.examples) {
        expect(example.title.trim()).not.toBe("");
        expect(example.input["workspace"]).toBe("/work/ia-demo");
        expect(schema.safeParse(example.input).success).toBe(true);
      }
    });

    it("tells the agent about the next step and the buildable frontier", () => {
      expect(text.description).toContain("next");
      expect(text.description).toContain("ready_to_build");
    });
  });

  describe("submit_invention_build", () => {
    const { description, examples } = SUBMIT_INVENTION_BUILD_TEXT;

    it("distinguishes an incomplete red check from a killed mutant", () => {
      expect(description).toContain("finish with a nonzero exit code");
      expect(description).toContain("missing exit code cannot establish red");
      expect(description).toContain("counts as a killed mutant");
    });

    it("is honest that it runs a command with the user's permissions", () => {
      for (const phrase of ["no shell", "not a sandbox", "build.passed"]) {
        expect(description).toContain(phrase);
      }
      expect(description).toContain("permissions");
    });

    it("states the sizing and refusal rules", () => {
      for (const phrase of ["120", "non-blank", "decomposition", "changed"]) {
        expect(description).toContain(phrase);
      }
    });

    it("shows a leaf with files and a glue node with only a test file", () => {
      const inputs = examples.map((example) =>
        submitInventionBuildInputSchema.parse(example.input),
      );
      expect(inputs.some((input) => input.files.length > 0)).toBe(true);
      expect(
        inputs.some(
          (input) => input.files.length === 0 && input.test_files.length > 0,
        ),
      ).toBe(true);
    });
  });

  describe("v3 build options", () => {
    it("names mutation, claims, early cutoff and spill", () => {
      const { description } = SUBMIT_INVENTION_BUILD_TEXT;
      for (const word of [
        "require_mutation",
        "tests_weak",
        "claimed_elsewhere",
        "spilled",
        "240",
        "early cutoff",
        "tree_order",
      ])
        expect(description).toContain(word);
    });

    it("names the new inspect views", () => {
      for (const view of ["waves", "report", "claims"])
        expect(INSPECT_INVENTION_TEXT.description).toContain(view);
    });
  });

  describe("v4 build options", () => {
    it("names isolate, reuses and catalog_drift in submit", () => {
      for (const word of [
        "isolate: true",
        "reuses",
        "catalog_drift",
        "reused_from",
      ])
        expect(SUBMIT_INVENTION_BUILD_TEXT.description).toContain(word);
    });

    it("names stale, rebuild and estimate_ratios in inspect", () => {
      for (const word of ["stale", "rebuild", "estimate_ratios"])
        expect(INSPECT_INVENTION_TEXT.description).toContain(word);
    });
  });

  describe("inspect_invention", () => {
    it("names the views and verify_files", () => {
      const { description } = INSPECT_INVENTION_TEXT;
      for (const phrase of ["summary", "tree", "node", "verify_files"]) {
        expect(description).toContain(phrase);
      }
    });

    it("shows the tree view and verify_files", () => {
      const inputs = INSPECT_INVENTION_TEXT.examples.map((example) =>
        inspectInventionInputSchema.parse(example.input),
      );
      expect(inputs.some((input) => input.view === "tree")).toBe(true);
      expect(inputs.some((input) => input.verify_files)).toBe(true);
    });
  });

  describe("submit_invention_build examples", () => {
    const leaf = () => {
      const example = SUBMIT_INVENTION_BUILD_TEXT.examples.find(
        (candidate) => "files" in candidate.input,
      );
      return submitInventionBuildInputSchema.parse(example?.input);
    };
    const glue = () => {
      const example = SUBMIT_INVENTION_BUILD_TEXT.examples.find(
        (candidate) => !("files" in candidate.input),
      );
      return submitInventionBuildInputSchema.parse(example?.input);
    };

    it("demonstrates a red-first leaf build", () => {
      expect(leaf().require_red).toBe(true);
      expect(glue().require_red).toBe(false);
    });

    it("spells out the mutation defaults the schema applies", () => {
      const defaults = submitInventionBuildInputSchema.parse({
        workspace: "/work/ia-demo",
        node_id: "1",
        test_files: ["a.test.ts"],
        test_command: ["x"],
        require_mutation: {},
      }).require_mutation;
      expect(leaf().require_mutation).toEqual(defaults);
      expect(leaf().require_mutation).toEqual({
        min_score: 0.6,
        max_mutants: 8,
      });
    });

    it("gives the glue example an explicit one-minute timeout", () => {
      expect(glue().timeout_ms).toBe(60_000);
      expect(leaf().timeout_ms).toBeGreaterThan(glue().timeout_ms);
    });

    it("states the real leaf and spill limits", () => {
      const { description } = SUBMIT_INVENTION_BUILD_TEXT;
      expect(description).toContain(`${INVENTION_NODE_LOC_LIMIT}`);
      expect(description).toContain(`${INVENTION_NODE_LOC_SPILL_LIMIT}`);
    });
  });
});

describe("v5 build options", () => {
  it("names the new mutation operators, ignore, resolved tests and the 2048 limit", () => {
    for (const word of [
      "removed call statement",
      "negated `if` or `while`",
      "empty value",
      "require_mutation.ignore",
      ".ia/config.json",
      "2048",
    ])
      expect(SUBMIT_INVENTION_BUILD_TEXT.description).toContain(word);
  });

  it("documents the plan view and demonstrates it", () => {
    expect(INSPECT_INVENTION_TEXT.description).toContain("plan for a Markdown");
    const inputs = INSPECT_INVENTION_TEXT.examples.map((example) =>
      inspectInventionInputSchema.parse(example.input),
    );
    expect(inputs.some((input) => input.view === "plan")).toBe(true);
  });

  it("documents the open defects view and demonstrates it", () => {
    expect(INSPECT_INVENTION_TEXT.description).toContain(".ia/defects.jsonl");
    const inputs = INSPECT_INVENTION_TEXT.examples.map((example) =>
      inspectInventionInputSchema.parse(example.input),
    );
    expect(inputs.some((input) => input.view === "defects")).toBe(true);
  });
});

describe("v6 inspect views", () => {
  const parsed = (title: string) =>
    inspectInventionInputSchema.parse(
      INSPECT_INVENTION_TEXT.examples.find((e) => e.title.startsWith(title))
        ?.input,
    );

  it("documents impact, html and digest", () => {
    for (const word of [
      "`impact`",
      "`since`",
      "`rebuild`",
      "`rebuild_if_interface_changes`",
      "`changed`",
      "`html`",
      "self-contained",
      "`digest`",
      "`mounts`",
      "without `since`",
    ])
      expect(INSPECT_INVENTION_TEXT.description).toContain(word);
  });

  it("demonstrates each new view with its required argument", () => {
    const impact = parsed("List what a change");
    expect(impact.view).toBe("impact");
    expect(impact.since).toBe("main");
    expect(parsed("Render").view).toBe("html");
    const digest = parsed("Get the subtree digest");
    expect(digest.view).toBe("digest");
    expect(digest.node_id).toBe("1.1");
  });
});
