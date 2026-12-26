import { describe, expect, it } from "vitest";
import {
  children,
  fan,
  nested,
  os,
  typesLedger,
} from "./inventionImports.fixture.js";
import { importSetsFor, MAX_IMPORTS } from "./inventionImports.js";
import type { InventionLedger } from "./inventionLedger.js";
import {
  aBuild,
  built,
  glued,
  hex,
  joined,
  ledgerOf,
  node,
  two,
  unit,
} from "./inventionNestedDigest.fixture.js";
import { nestedProgress } from "./inventionNestedDigest.js";

// The sets of imports of a nested leaf: importSetsFor of inventionImports.ts.

const typesSet = {
  name: "types",
  node_id: "1.1.1",
  from: "lib/types",
  files: [{ path: "src/types.h", sha256: hex("1") }],
};
const mmSet = {
  name: "mm",
  node_id: "1.1.2",
  from: "mm",
  files: [
    { path: "src/a.c", sha256: hex("a") },
    { path: "src/b.c", sha256: hex("b") },
  ],
};
/** The files the memory manager of the OS gets from the given ledger of the types. */
const filesFrom = (provider: InventionLedger) => {
  const from = new Map([["lib/types", provider]]);
  const sets = importSetsFor(os(), "1.1.2", from);
  return sets.ok ? (sets.value[0]?.files ?? []) : [];
};
const errorOf = (result: { ok: boolean; error?: string }): string =>
  result.ok ? "ok" : (result.error ?? "");

describe("importSetsFor", () => {
  it("follows the dependencies of three nested leaves", () => {
    const third = importSetsFor(os(), "1.2", children());
    expect(third).toEqual({ ok: true, value: [typesSet, mmSet] });
    const second = importSetsFor(os(), "1.1.2", children());
    expect(second).toEqual({ ok: true, value: [typesSet] });
    const first = importSetsFor(os(), "1.1.1", new Map());
    expect(first).toEqual({ ok: true, value: [] });
  });

  it("leaves out test files, paths under imports/, the root Makefile and a repeated path", () => {
    const older = built(2, { "src/a.h": hex("a"), "docs/Makefile": "m" });
    const newer = built(3, {
      "src/b.c": hex("b"),
      "tests/test_b.c": hex("2"),
      "imports/zz/src/z.h": hex("3"),
      Makefile: hex("4"),
      "src/a.h": hex("5"),
    });
    const provider = ledgerOf(
      node("1", joined),
      node("1.1", unit, newer),
      node("1.2", unit, older),
    );
    expect(filesFrom(provider)).toEqual([
      { path: "docs/Makefile", sha256: "m" },
      { path: "src/a.h", sha256: hex("a") },
      { path: "src/b.c", sha256: hex("b") },
    ]);
  });

  it("counts the build of a split only when the split has integration tests", () => {
    const pathsOf = (provider: InventionLedger): string[] =>
      filesFrom(provider).map((file) => file.path);
    expect(pathsOf(glued("none"))).toEqual(["src/a.c", "src/b.c"]);
    expect(pathsOf(glued("tests"))).toEqual([
      "src/a.c",
      "src/b.c",
      "src/glue.c",
    ]);
  });
});

describe("importSetsFor refusals", () => {
  it("refuses a provider with no ledger and one that is not complete", () => {
    const none = new Map([["lib/types", typesLedger()]]);
    expect(errorOf(importSetsFor(os(), "1.2", none))).toBe(
      "mm has no ledger yet",
    );
    const half = two(aBuild(), null);
    const open = new Map([
      ["lib/types", typesLedger()],
      ["mm", half],
    ]);
    expect(errorOf(importSetsFor(os(), "1.2", open))).toBe(
      `mm is not complete: ${nestedProgress(half)}`,
    );
    expect(nestedProgress(half)).toContain("1 of 2 leaves complete");
  });

  it("refuses a folder that gives no import name", () => {
    const ledger = ledgerOf(
      node("1", joined),
      nested("1.1", "drivers/virtio-gpu"),
      nested("1.2", "fs", ["1.1"]),
    );
    expect(errorOf(importSetsFor(ledger, "1.2", new Map()))).toBe(
      "drivers/virtio-gpu gives no import name; name the folder with letters, digits and _",
    );
  });

  it("refuses two providers that give one name", () => {
    const { ledger, consumer } = fan(2, (index) => ["mm", "sub/mm"][index]!);
    expect(errorOf(importSetsFor(ledger, consumer, new Map()))).toBe(
      "mm and sub/mm would both be the import mm; rename one of the two folders",
    );
  });

  it("refuses more imports than the limit and takes the limit itself", () => {
    const over = fan(MAX_IMPORTS + 1);
    expect(errorOf(importSetsFor(over.ledger, over.consumer, new Map()))).toBe(
      "17 nested inventions would be imported, and one invention may import at most 16",
    );
    const full = fan(MAX_IMPORTS);
    expect(errorOf(importSetsFor(full.ledger, full.consumer, new Map()))).toBe(
      "p0 has no ledger yet",
    );
  });

  it("refuses a provider that holds nested inventions of its own", () => {
    const pin = { digest: hex("9"), detail: "nested invention in slab" };
    const holder = ledgerOf(
      node("1", joined),
      node("1.1", unit, built(2, { "src/a.c": hex("a") })),
      { ...nested("1.2", "slab"), build: { ...built(3, {}), pin } },
    );
    const from = new Map([["lib/types", holder]]);
    expect(errorOf(importSetsFor(os(), "1.1.2", from))).toBe(
      "lib/types holds nested inventions of its own, and only a part without them can be imported",
    );
  });
});
