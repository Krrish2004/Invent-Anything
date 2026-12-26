import { describe, expect, it } from "vitest";

import { dispatchInventionInputSchema } from "../../domain/invention/inventionDispatchRequests.js";
import { DISPATCH_INVENTION_TEXT } from "./inventionDispatchToolText.js";

describe("dispatch_invention tool text", () => {
  it("has valid titled examples, with preview as the default", () => {
    for (const example of DISPATCH_INVENTION_TEXT.examples) {
      expect(example.title.trim()).not.toBe("");
      expect(
        dispatchInventionInputSchema.safeParse(example.input).success,
      ).toBe(true);
    }
    const first = DISPATCH_INVENTION_TEXT.examples[0];
    expect(dispatchInventionInputSchema.parse(first?.input).apply).toBe(false);
  });

  it("documents the builder config, the apply steps, test-first, pins and safety", () => {
    for (const word of [
      "`builder`",
      ".ia/config.json",
      "`concurrency` 1 to 3",
      "`timeout_ms`",
      "`attempts` 1 to 3",
      "refused without one",
      "Without `apply`",
      "claims the node",
      ".ia/briefs/<id>.md",
      "command + [brief path]",
      "no shell",
      "appends the reason",
      "releases the claim",
      "test-first",
      "`require_red`",
      "At any concurrency",
      "exact planned paths or implied boot inputs",
      "contents still match",
      "`removed` and `unattributed`",
      "pinned without a builder run",
      "ia invention-reviewer claude",
      ".ia/briefs/review-<id>.md",
      "ia invention-image",
      "`dispatched`",
      "not a sandbox",
      "user's permissions",
    ])
      expect(DISPATCH_INVENTION_TEXT.description).toContain(word);
  });

  it("shows the preview, a limited run and a run of two chosen leaves", () => {
    const [preview, limited, chosen] = DISPATCH_INVENTION_TEXT.examples.map(
      (e) => e.input as Record<string, unknown>,
    );
    expect(DISPATCH_INVENTION_TEXT.examples).toHaveLength(3);
    expect(preview).toEqual({ workspace: "/work/ia-demo" });
    expect(limited).toEqual({
      workspace: "/work/ia-demo",
      apply: true,
      limit: 10,
    });
    expect(chosen).toEqual({
      workspace: "/work/ia-demo",
      apply: true,
      node_ids: ["1.1", "1.2"],
    });
    for (const input of [preview, limited, chosen])
      expect(dispatchInventionInputSchema.parse(input).workspace).toBe(
        "/work/ia-demo",
      );
  });
});
