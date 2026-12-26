import { describe, expect, it } from "vitest";
import { briefRules } from "./inventionBriefRules.js";

const rules = (
  ownedElsewhere: readonly string[] = [],
  kind: "split" | "buildable" = "buildable",
): string =>
  briefRules({ workspace: "/w", nodeId: "1.2", kind, ownedElsewhere });

const submitJson = (text: string): Record<string, unknown> => {
  const match = /```json\n([\s\S]*?)\n```/u.exec(text);
  return JSON.parse(match?.[1] ?? "null") as Record<string, unknown>;
};

describe("briefRules", () => {
  it("states the size and test-first rules", () => {
    const text = rules();
    expect(text).toContain("120 non-blank lines");
    expect(text).toContain("Test first");
    expect(text).toContain("import only this node's upstream nodes");
    expect(text).not.toContain("test:local");
    expect(text).toContain("must fail");
  });

  it("emits the exact submit JSON with require_red", () => {
    const json = submitJson(rules());
    expect(json).toMatchObject({
      workspace: "/w",
      node_id: "1.2",
      require_red: true,
    });
    expect(Array.isArray(json["files"])).toBe(true);
    expect(Array.isArray(json["test_files"])).toBe(true);
    expect(rules()).toContain("submit_invention_build");
  });

  it("escapes a hostile workspace string in the JSON", () => {
    const text = briefRules({
      workspace: '/w"\n```',
      nodeId: "1",
      kind: "buildable",
      ownedElsewhere: [],
    });
    expect(submitJson(text)["workspace"]).toBe('/w"\n```');
  });

  it("names glue files for a split", () => {
    expect(rules([], "split")).toContain("glue");
  });

  it("lists files not to touch, or none", () => {
    expect(rules()).toContain("None recorded.");
    const text = rules(["src/a.ts", "src/b.ts"]);
    expect(text).toContain("- `src/a.ts`");
    expect(text).toContain("- `src/b.ts`");
  });

  it("caps the list at 50 and counts the rest", () => {
    const many = Array.from({ length: 53 }, (_, i) => `src/f${i}.ts`);
    const text = rules(many);
    expect(text).toContain("src/f49.ts");
    expect(text).not.toContain("src/f50.ts");
    expect(text).toContain("and 3 more");
    expect(rules(many.slice(0, 50))).not.toContain("more");
  });
});
