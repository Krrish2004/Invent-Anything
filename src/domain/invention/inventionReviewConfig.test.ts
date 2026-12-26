import { describe, expect, it } from "vitest";
import {
  DEFAULT_REVIEW_LENSES,
  REVIEW_LENSES,
  reviewerConfigSchema,
  reviewsLeaf,
} from "./inventionReviewConfig.js";

const accepts = (input: unknown) =>
  reviewerConfigSchema.safeParse(input).success;
const preset = (extra: object) => accepts({ preset: "claude", ...extra });

describe("reviewer config schema", () => {
  it("defaults the lenses, concurrency, timeout and completeness", () => {
    expect(reviewerConfigSchema.parse({ preset: "claude" })).toEqual({
      preset: "claude",
      lenses: ["contract", "interfaces", "coverage"],
      concurrency: 1,
      timeout_ms: 600_000,
      completeness: true,
    });
    expect(DEFAULT_REVIEW_LENSES).toEqual([
      "contract",
      "interfaces",
      "coverage",
    ]);
    expect(REVIEW_LENSES).toEqual([
      "contract",
      "interfaces",
      "facts",
      "coverage",
    ]);
  });

  it("gives every parse its own default lenses", () => {
    const first = reviewerConfigSchema.parse({ preset: "claude" });
    first.lenses.push("facts");
    const second = reviewerConfigSchema.parse({ preset: "claude" });
    expect(second.lenses).toEqual(["contract", "interfaces", "coverage"]);
  });

  it("leaves the optional fields unset", () => {
    const parsed = reviewerConfigSchema.parse({ command: ["review"] });
    expect(parsed.command).toEqual(["review"]);
    const unset = ["preset", "model", "max_run_usd", "min_loc", "max_depth"];
    for (const key of unset) expect(parsed).not.toHaveProperty(key);
  });

  it("requires exactly one of command and preset", () => {
    expect(accepts({ command: ["review"] })).toBe(true);
    expect(accepts({ preset: "claude" })).toBe(true);
    expect(accepts({})).toBe(false);
    const both = reviewerConfigSchema.safeParse({
      command: ["review"],
      preset: "claude",
    });
    expect(both.success).toBe(false);
    expect(both.error?.issues[0]?.message).toBe(
      "give exactly one of command and preset",
    );
  });

  it("bounds the command, the preset and the model like the planner's", () => {
    const words = (count: number) => Array.from({ length: count }, () => "x");
    expect(accepts({ command: [] })).toBe(false);
    expect(accepts({ command: [""] })).toBe(false);
    expect(accepts({ command: ["x".repeat(4096)] })).toBe(true);
    expect(accepts({ command: ["x".repeat(4097)] })).toBe(false);
    expect(accepts({ command: words(64) })).toBe(true);
    expect(accepts({ command: words(65) })).toBe(false);
    expect(accepts({ preset: "gpt" })).toBe(false);
    expect(preset({ model: "m".repeat(64) })).toBe(true);
    expect(preset({ model: "m".repeat(65) })).toBe(false);
    expect(preset({ model: "" })).toBe(false);
  });

  it("takes any set of distinct lenses, also none", () => {
    expect(preset({ lenses: ["facts"] })).toBe(true);
    expect(preset({ lenses: [...REVIEW_LENSES] })).toBe(true);
    const off = reviewerConfigSchema.parse({ preset: "claude", lenses: [] });
    expect(off.lenses).toEqual([]);
  });

  it("refuses duplicate and unknown lenses", () => {
    expect(preset({ lenses: ["facts", "facts"] })).toBe(false);
    expect(preset({ lenses: ["style"] })).toBe(false);
    expect(preset({ lenses: [...REVIEW_LENSES, "contract"] })).toBe(false);
    expect(preset({ lenses: "contract" })).toBe(false);
  });

  it("bounds concurrency to 1..3", () => {
    expect(preset({ concurrency: 0 })).toBe(false);
    expect(preset({ concurrency: 1 })).toBe(true);
    expect(preset({ concurrency: 3 })).toBe(true);
    expect(preset({ concurrency: 4 })).toBe(false);
    expect(preset({ concurrency: 1.5 })).toBe(false);
  });

  it("bounds timeout_ms to 1000..3_600_000 and max_run_usd to above 0..1000", () => {
    expect(preset({ timeout_ms: 1000 })).toBe(true);
    expect(preset({ timeout_ms: 999 })).toBe(false);
    expect(preset({ timeout_ms: 3_600_000 })).toBe(true);
    expect(preset({ timeout_ms: 3_600_001 })).toBe(false);
    expect(preset({ max_run_usd: 0.01 })).toBe(true);
    expect(preset({ max_run_usd: 1000 })).toBe(true);
    expect(preset({ max_run_usd: 0 })).toBe(false);
    expect(preset({ max_run_usd: 1000.5 })).toBe(false);
  });

  it("bounds min_loc to 1..120 and max_depth to 0..24", () => {
    expect(preset({ min_loc: 1 })).toBe(true);
    expect(preset({ min_loc: 120 })).toBe(true);
    expect(preset({ min_loc: 0 })).toBe(false);
    expect(preset({ min_loc: 121 })).toBe(false);
    expect(preset({ max_depth: 0 })).toBe(true);
    expect(preset({ max_depth: 24 })).toBe(true);
    expect(preset({ max_depth: -1 })).toBe(false);
    expect(preset({ max_depth: 25 })).toBe(false);
    expect(preset({ max_depth: 1.5 })).toBe(false);
  });

  it("takes completeness as a boolean and refuses an unknown key", () => {
    const quiet = reviewerConfigSchema.parse({
      preset: "claude",
      completeness: false,
    });
    expect(quiet.completeness).toBe(false);
    expect(preset({ completeness: "yes" })).toBe(false);
    expect(preset({ attempts: 2 })).toBe(false);
  });

  it("describes every field", () => {
    for (const [key, field] of Object.entries(reviewerConfigSchema.shape))
      expect(field.description ?? "", key).not.toBe("");
  });
});

describe("reviewsLeaf", () => {
  const lenses = [...DEFAULT_REVIEW_LENSES];
  const leaf = { node_id: "1.2.1", estimated_loc: 40 };

  it("reviews every leaf when no filter is set", () => {
    expect(reviewsLeaf({ lenses }, leaf)).toBe(true);
    const root = { node_id: "1", estimated_loc: 1 };
    expect(reviewsLeaf({ lenses }, root)).toBe(true);
  });

  it("reviews no leaf without a lens", () => {
    expect(reviewsLeaf({ lenses: [] }, leaf)).toBe(false);
    const filters = { lenses: [], min_loc: 1, max_depth: 24 };
    expect(reviewsLeaf(filters, leaf)).toBe(false);
  });

  it("skips a leaf smaller than min_loc", () => {
    expect(reviewsLeaf({ lenses, min_loc: 40 }, leaf)).toBe(true);
    expect(reviewsLeaf({ lenses, min_loc: 41 }, leaf)).toBe(false);
  });

  it("skips a leaf deeper than max_depth, the root being depth 0", () => {
    expect(reviewsLeaf({ lenses, max_depth: 2 }, leaf)).toBe(true);
    expect(reviewsLeaf({ lenses, max_depth: 1 }, leaf)).toBe(false);
    const root = { node_id: "1", estimated_loc: 40 };
    expect(reviewsLeaf({ lenses, max_depth: 0 }, root)).toBe(true);
  });

  it("needs both filters to hold", () => {
    const both = (min_loc: number, max_depth: number) =>
      reviewsLeaf({ lenses, min_loc, max_depth }, leaf);
    expect(both(40, 2)).toBe(true);
    expect(both(41, 2)).toBe(false);
    expect(both(40, 1)).toBe(false);
  });

  it("takes a parsed reviewer block as it is", () => {
    const reviewer = reviewerConfigSchema.parse({ preset: "claude" });
    expect(reviewsLeaf(reviewer, leaf)).toBe(true);
    const off = reviewerConfigSchema.parse({ preset: "claude", lenses: [] });
    expect(reviewsLeaf(off, leaf)).toBe(false);
  });
});
