import { describe, expect, it } from "vitest";
import { inventionTestCommandSchema } from "./inventionTestCommand.js";

describe("inventionTestCommandSchema bounds", () => {
  it("accepts a 4096-character word and refuses 4097", () => {
    expect(
      inventionTestCommandSchema.safeParse(["a".repeat(4096)]).success,
    ).toBe(true);
    expect(
      inventionTestCommandSchema.safeParse(["a".repeat(4097)]).success,
    ).toBe(false);
  });

  it("accepts one word and refuses an empty command", () => {
    expect(inventionTestCommandSchema.safeParse(["vitest"]).success).toBe(true);
    expect(inventionTestCommandSchema.safeParse([]).success).toBe(false);
  });

  it("accepts 64 words and refuses 65", () => {
    expect(
      inventionTestCommandSchema.safeParse(Array(64).fill("a")).success,
    ).toBe(true);
    expect(
      inventionTestCommandSchema.safeParse(Array(65).fill("a")).success,
    ).toBe(false);
  });

  it("refuses a blank word", () => {
    expect(inventionTestCommandSchema.safeParse(["  "]).success).toBe(false);
  });
});
