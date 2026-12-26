import { describe, expect, it } from "vitest";
import { dispatchInventionInputSchema } from "./inventionDispatchRequests.js";

const workspace = "/work/space";

describe("dispatchInventionInputSchema", () => {
  it("defaults to a 50-leaf preview of every claimable leaf", () => {
    expect(dispatchInventionInputSchema.parse({ workspace })).toEqual({
      workspace,
      apply: false,
      limit: 50,
    });
  });

  it("accepts an explicit repair opt-in", () => {
    expect(
      dispatchInventionInputSchema.parse({ workspace, repair: true }).repair,
    ).toBe(true);
    expect(
      dispatchInventionInputSchema.safeParse({ workspace, repair: "yes" })
        .success,
    ).toBe(false);
  });

  it("bounds the limit to 1..500 and takes chosen leaves", () => {
    const parse = (extra: object) =>
      dispatchInventionInputSchema.safeParse({ workspace, ...extra }).success;
    expect([parse({ limit: 1 }), parse({ limit: 500 })]).toEqual([true, true]);
    expect([parse({ limit: 0 }), parse({ limit: 501 })]).toEqual([
      false,
      false,
    ]);
    expect(parse({ node_ids: ["1.1", "1.2"], apply: true })).toBe(true);
    expect(parse({ node_ids: [] })).toBe(false);
    expect(parse({ other: 1 })).toBe(false);
  });
});
