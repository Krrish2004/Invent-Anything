import { describe, expect, it } from "vitest";
import {
  externalLayout,
  reRootId,
  uniquePackages,
  type ExternalPackage,
} from "./inventionExternalLayout.js";
import type { InventionProposedNode } from "./inventionResults.js";

const pkg = (name: string, version = "1.0.0"): ExternalPackage => ({
  ecosystem: "npm",
  name,
  version,
});
const leaf = (id: string, files: string[], deps: string[] = []) =>
  ({
    node_id: id,
    title: id === "1" ? "proj" : `leaf ${id}`,
    goal: "g",
    kind: "buildable",
    files,
    estimated_loc: 10,
    depends_on: deps,
  }) as InventionProposedNode;

describe("externalLayout", () => {
  it("renumbers ids and their dependencies under 1.2", () => {
    expect(reRootId("1")).toBe("1.2");
    expect(reRootId("1.2.1")).toBe("1.2.2.1");
  });

  it("returns null with no packages", () => {
    expect(externalLayout([leaf("1", ["a.ts"])], new Map())).toBeNull();
  });

  it("dedupes and sorts packages by name", () => {
    const got = uniquePackages(
      new Map([
        ["a", [pkg("zod"), pkg("axios")]],
        ["b", [pkg("zod")]],
      ]),
    );
    expect(got.map((p) => p.name)).toEqual(["axios", "zod"]);
  });

  it("lays out root, existing subtree and re-rooted source", () => {
    const source = [
      { ...leaf("1", []), kind: "split", glue: "x", files: undefined },
      leaf("1.1", ["a.ts"]),
      leaf("1.2", ["b.ts"], ["1.1"]),
    ] as InventionProposedNode[];
    const laid = externalLayout(
      source,
      new Map([["b.ts", [pkg("zod"), pkg("axios")]]]),
    );
    const byId = new Map(laid?.proposal.map((n) => [n.node_id, n]));
    expect([...byId.keys()]).toEqual([
      "1",
      "1.1",
      "1.1.1",
      "1.1.2",
      "1.2",
      "1.2.1",
      "1.2.2",
    ]);
    expect(byId.get("1.1.1")?.title).toBe("axios");
    expect(byId.get("1.2.2")?.depends_on).toEqual(["1.2.1", "1.1.2", "1.1.1"]);
    expect(byId.get("1.2.1")?.depends_on).toEqual([]);
    expect([...(laid?.ids ?? [])]).toEqual(["1.1.1", "1.1.2"]);
    expect(laid?.commands).toHaveLength(4);
  });

  it("compresses over 64 packages imported by one file", () => {
    const pkgs = Array.from({ length: 70 }, (_, i) =>
      pkg(`p${String(i).padStart(2, "0")}`),
    );
    const laid = externalLayout(
      [leaf("1", ["a.ts"])],
      new Map([["a.ts", pkgs]]),
    );
    const source = laid?.proposal.find((n) => n.node_id === "1.2");
    expect(source?.kind).toBe("buildable");
    expect(source?.depends_on).toEqual(["1.1"]);
  });
});
