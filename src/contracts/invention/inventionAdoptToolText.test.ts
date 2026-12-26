import { describe, expect, it } from "vitest";

import { adoptInventionInputSchema } from "../../domain/invention/inventionMaintenanceRequests.js";
import { ADOPT_INVENTION_TEXT } from "./inventionAdoptToolText.js";

const parsed = (title: string) => {
  const example = ADOPT_INVENTION_TEXT.examples.find((e) =>
    e.title.startsWith(title),
  );
  return adoptInventionInputSchema.parse(example?.input);
};

describe("adopt_invention text", () => {
  it("has valid titled examples and next/ready_to_build", () => {
    expect(ADOPT_INVENTION_TEXT.description).toContain("ready_to_build");
    for (const example of ADOPT_INVENTION_TEXT.examples) {
      expect(example.title.trim()).not.toBe("");
      expect(adoptInventionInputSchema.safeParse(example.input).success).toBe(
        true,
      );
    }
  });

  it("states the real defaults and the documented options", () => {
    const real = adoptInventionInputSchema.parse({
      workspace: "/w",
      files: ["a.ts"],
    });
    const { description } = ADOPT_INVENTION_TEXT;
    expect(real.apply).toBe(false);
    expect(real.build).toBe(true);
    expect(description).toContain(`default ${real.concurrency}`);
    for (const word of [
      "apply: true",
      "build: false",
      "require_red",
      "nonzero exit code against empty stubs",
      "capped at 120",
      ".ia/config.json",
      "focused_command",
      'integration: "none"',
      "tree_order",
      "file_owned_elsewhere",
      "not_insertable",
      "depth_limit",
      "1 to 512",
      "bootstraps one from nothing",
      "`name`",
      "`goal`",
      "workspace directory's name",
      "dependency layout",
      "detect",
      "1 to 8",
    ])
      expect(description).toContain(word);
  });

  it("demonstrates what the example titles say", () => {
    const preview = parsed("Preview");
    expect(preview.apply).toBe(false);
    expect(preview.files).toHaveLength(2);
    const boot = parsed("Bootstrap");
    expect(boot.apply).toBe(true);
    expect(boot.name).toBe("rate-limit");
    expect(boot.goal).toBeDefined();
    expect(boot.build).toBe(true);
    const decided = parsed("Adopt a file and stop");
    expect(decided.apply).toBe(true);
    expect(decided.build).toBe(false);
    const parallel = parsed("Adopt and build in parallel");
    expect(parallel.concurrency).toBeGreaterThan(1);
    expect(parallel.require_red).toBe(true);
    expect(parallel.apply).toBe(true);
  });
});
