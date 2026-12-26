import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  children,
  existing,
  fan,
  nested,
  os,
} from "./inventionImports.fixture.js";
import {
  asImportSource,
  IMPORT_MARKER,
  importDigest,
  importNameOf,
  importPlanProblem,
  importProviders,
  importSetsFor,
  importSourceOf,
  MAX_IMPORTS,
} from "./inventionImports.js";
import {
  hex,
  joined,
  ledgerOf,
  node,
  unit,
} from "./inventionNestedDigest.fixture.js";

// importSetsFor is tested in inventionImportsSets.test.ts.

describe("asImportSource and importSourceOf", () => {
  it("gives an import source back as it is", () => {
    const source = { kind: "import", name: "mm" };
    expect(asImportSource(source)).toBe(source);
    expect(importSourceOf(existing("1", source))).toBe(source);
  });

  it("gives undefined for another kind and for an import with no name text", () => {
    const folder = { kind: "invention", path: "mm" };
    const numbered = { kind: "import", name: 7 };
    expect(asImportSource(folder)).toBeUndefined();
    expect(asImportSource({ kind: "import" })).toBeUndefined();
    expect(asImportSource(numbered)).toBeUndefined();
  });

  it("gives undefined for a nested leaf, a built leaf, a split, an undecided node and no node", () => {
    expect(importSourceOf(nested("1", "mm"))).toBeUndefined();
    expect(importSourceOf(node("1", unit))).toBeUndefined();
    expect(importSourceOf(node("1", joined))).toBeUndefined();
    expect(importSourceOf(node("1", null))).toBeUndefined();
    expect(importSourceOf(undefined)).toBeUndefined();
  });
});

describe("importNameOf", () => {
  it("is the last segment of the folder", () => {
    expect(importNameOf("mm")).toBe("mm");
    expect(importNameOf("sub/mm")).toBe("mm");
    expect(importNameOf("./drivers/virtio_gpu/")).toBe("virtio_gpu");
    expect(importNameOf("a".repeat(64))).toBe("a".repeat(64));
  });

  it("is undefined when that segment is no import name", () => {
    for (const path of ["virtio-gpu", "sub/my.lib", ".", "", "..", "/"])
      expect(importNameOf(path)).toBeUndefined();
    expect(importNameOf("a".repeat(65))).toBeUndefined();
  });

  it("goes with a marker file and a limit", () => {
    expect(IMPORT_MARKER).toBe("Makefile");
    expect(MAX_IMPORTS).toBe(16);
  });
});

describe("importProviders", () => {
  it("lists the nested leaves upstream of a node in post-order", () => {
    expect(importProviders(os(), "1.2")).toEqual([
      { node_id: "1.1.1", path: "lib/types" },
      { node_id: "1.1.2", path: "mm" },
    ]);
    expect(importProviders(os(), "1.1.2")).toEqual([
      { node_id: "1.1.1", path: "lib/types" },
    ]);
  });

  it("is empty for a node with nothing upstream, with only built leaves upstream, and for no node", () => {
    const ledger = ledgerOf(
      node("1", joined),
      node("1.1", unit),
      nested("1.2", "fs", ["1.1"]),
    );
    expect(importProviders(os(), "1.1.1")).toEqual([]);
    expect(importProviders(ledger, "1.2")).toEqual([]);
    expect(importProviders(os(), "1.2.2")).toEqual([]);
  });
});

describe("importPlanProblem", () => {
  it("is undefined for nested leaves that can be imported, and for none", () => {
    expect(importPlanProblem(os(), ["1.1.2"])).toBeUndefined();
    expect(importPlanProblem(os(), [])).toBeUndefined();
    expect(importPlanProblem(os(), ["1.9"])).toBeUndefined();
  });

  it("names what a new decision could not import, the upstream of its dependencies included", () => {
    const ledger = ledgerOf(
      node("1", joined),
      node("1.1", joined),
      nested("1.1.1", "virtio-gpu"),
      nested("1.1.2", "mm", ["1.1.1"]),
      node("1.2", null),
    );
    expect(importPlanProblem(ledger, ["1.1.2"])).toBe(
      "virtio-gpu gives no import name; name the folder with letters, digits and _",
    );
    const many = fan(MAX_IMPORTS + 1);
    expect(importPlanProblem(many.ledger, many.ids)).toContain("at most 16");
    const full = fan(MAX_IMPORTS);
    expect(importPlanProblem(full.ledger, full.ids)).toBeUndefined();
  });
});

describe("importDigest", () => {
  const a = { path: "src/a.c", sha256: hex("a") };
  const b = { path: "src/b.c", sha256: hex("b") };
  const sha256 = (text: string): string =>
    createHash("sha256").update(text).digest("hex");

  it("hashes the sorted lines, whatever the order of the files", () => {
    const lines = `file:src/a.c:${hex("a")}\nfile:src/b.c:${hex("b")}`;
    expect(importDigest([a, b])).toBe(sha256(lines));
    expect(importDigest([b, a])).toBe(sha256(lines));
    expect(importDigest([a, b, a])).toBe(sha256(lines));
    expect(importDigest([])).toBe(sha256(""));
  });

  it("changes with a path, a content and the number of files", () => {
    const digest = importDigest([a, b]);
    expect(importDigest([a, { ...b, sha256: hex("c") }])).not.toBe(digest);
    expect(importDigest([a, { ...b, path: "src/c.c" }])).not.toBe(digest);
    expect(importDigest([a])).not.toBe(digest);
  });

  it("is the digest of the set that importSetsFor gives", () => {
    const sets = importSetsFor(os(), "1.1.2", children());
    const files = sets.ok ? (sets.value[0]?.files ?? []) : [];
    expect(importDigest(files)).toBe(sha256(`file:src/types.h:${hex("1")}`));
  });
});
