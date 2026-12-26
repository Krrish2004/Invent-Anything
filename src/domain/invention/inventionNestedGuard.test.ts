import { describe, expect, it } from "vitest";
import { ok } from "../result.js";
import type { InventionDecisionInput } from "./inventionDecision.js";
import type { NestedDecision } from "./inventionNestedGuard.js";
import {
  beside,
  check,
  existing,
  mounts,
  nested,
  nestedNode,
  node,
  open,
  os,
  plain,
  reuses,
  said,
  tree,
  unit,
} from "./inventionNestedGuard.fixture.js";
import { nestedPathProblem } from "./inventionNestedSource.js";

// The trees and helpers are in inventionNestedGuard.fixture.ts: `plain()` is a tree with no nested
// leaf, `os()` the same tree with a nested invention in mm/ at 1.1; 1.2.1 has files in kernel/,
// tests/ and lib/, and 1.2.2 is the node most cases decide. `said` gives `ok` or the refusal as
// `<rule> <node id>: <message>`.

describe("checkNestedDecision on a decision of another kind", () => {
  // Typed as the decide input on purpose: the type check of this file shows that every decision
  // the decide tool and the planner hand to newDecisionGuard fits NestedDecision.
  const others: InventionDecisionInput[] = [
    { kind: "split", glue: "g", depends_on: ["1.1"], children: [] },
    { kind: "atomic_fact", statement: "s", sources: [] },
    { kind: "blocked", constraint: "c", unblock_condition: null },
    { kind: "reopen" },
  ];

  it.each(others)("passes a $kind decision", (decision) => {
    expect(check(os(), "1.2.2", decision)).toEqual(ok(null));
  });

  it("looks at the kind first, whatever else the decision holds", () => {
    const refused = { ...nested("."), mounts, depends_on: ["1.1"] };
    expect(said(os(), "1.2.2", refused)).toContain("not_buildable 1.2.2: ");
    expect(said(os(), "1.2.2", { ...refused, kind: "split" })).toBe("ok");
  });
});

describe("existing together with mounts or reuses", () => {
  it("refuses an existing leaf that also mounts, and says what to drop", () => {
    expect(said(plain(), "1.1", { ...unit, existing, mounts })).toBe(
      "not_buildable 1.1: Node 1.1 is an existing leaf; it is pinned, not built, so mounts would never be checked. Drop mounts or drop existing.",
    );
  });

  it("refuses an existing leaf that also reuses, and names both when both are given", () => {
    expect(said(plain(), "1.1", { ...unit, existing, reuses })).toContain(
      "not_buildable 1.1: Node 1.1 is an existing leaf; it is pinned, not built, so reuses would never be checked.",
    );
    const both = { ...unit, existing, mounts, reuses };
    expect(said(plain(), "1.1", both)).toContain(
      "so mounts and reuses would never be checked. Drop mounts and reuses or drop existing.",
    );
  });

  it("refuses a nested invention that also mounts, before it looks at the folder", () => {
    expect(said(plain(), "1.1", { ...nested("."), mounts })).toContain(
      "not_buildable 1.1: Node 1.1 is an existing leaf; ",
    );
  });

  it("accepts mounts or reuses on a leaf that is built, and existing alone", () => {
    const files = ["src/a.c"];
    expect(said(plain(), "1.1", { ...unit, files, mounts })).toBe("ok");
    expect(said(plain(), "1.1", { ...unit, files, reuses })).toBe("ok");
    expect(said(plain(), "1.1", { ...unit, existing })).toBe("ok");
  });
});

describe("reuses.catalog", () => {
  const reusing = (catalog: string): NestedDecision => ({
    ...unit,
    files: ["src/a.c"],
    reuses: { ...reuses, catalog },
  });

  it("refuses a relative catalog when the node is decided, not only at submit", () => {
    expect(said(plain(), "1.1", reusing("shared/catalog.jsonl"))).toBe(
      'not_buildable 1.1: The catalog of reuses must be an absolute path, but "shared/catalog.jsonl" is relative. Give the full path of the catalog file.',
    );
    for (const catalog of ["catalog.jsonl", "./c.jsonl", "../c.jsonl", "C:c"]) {
      const answer = said(plain(), "1.1", reusing(catalog));
      expect(answer).toContain(`but "${catalog}" is relative.`);
    }
  });

  it("accepts a catalog that is absolute in the posix or in the win32 form", () => {
    const absolute = ["/srv/ia/c.jsonl", "C:\\ia\\c.jsonl", "\\\\host\\ia\\c"];
    for (const catalog of absolute)
      expect(said(plain(), "1.1", reusing(catalog)), catalog).toBe("ok");
  });
});

describe("a nested decision", () => {
  it("passes in a folder of its own, also beside a sibling folder", () => {
    const sibling = beside("drivers/gpu");
    expect(check(plain(), "1.1", nested("mm"))).toEqual(ok(null));
    expect(said(os(), "1.2.2", nested("./drivers/gpu/"))).toBe("ok");
    expect(said(sibling, "1.2", nested("drivers/net"))).toBe("ok");
  });

  it("does not take mm2 or drivers/mm for a folder that overlaps mm", () => {
    expect(said(os(), "1.2.2", nested("mm2"))).toBe("ok");
    expect(said(os(), "1.2.2", nested("drivers/mm"))).toBe("ok");
  });

  it("refuses a folder that nestedPathProblem refuses, with its sentence", () => {
    for (const path of [".", "/srv/mm", "../mm", ".ia", "mm/build"]) {
      const answer = said(plain(), "1.1", nested(path));
      expect(answer).toBe(`not_buildable 1.1: ${nestedPathProblem(path)}`);
    }
    expect(said(plain(), "1.1", nested("./"))).toBe(
      'not_buildable 1.1: A nested invention needs a folder of its own, but "./" is the workspace itself.',
    );
  });

  it("refuses a dependency, because a nested invention is self-contained", () => {
    const asked = { ...nested("fs"), depends_on: ["1.1", "1.2.1"] };
    expect(said(os(), "1.2.2", asked)).toContain(
      "invalid_dependency 1.2.2: A nested invention is self-contained and cannot depend on nodes of this tree, but depends_on names 1.1, 1.2.1. Give an empty depends_on",
    );
  });

  it("refuses the folder of another node's nested invention", () => {
    expect(said(os(), "1.2.2", nested("./mm/"))).toBe(
      "file_owned_elsewhere 1.2.2: The folder mm is already the folder of the nested invention of node 1.1. Choose a folder outside mm, or put this work into that invention.",
    );
  });

  it("refuses a folder inside another nested folder, and a folder that holds one", () => {
    expect(said(os(), "1.2.2", nested("mm/slab"))).toContain(
      "file_owned_elsewhere 1.2.2: The folder mm/slab lies inside mm, the folder of the nested invention of node 1.1. Choose a folder outside mm,",
    );
    expect(said(beside("mm/slab"), "1.2", nested("mm"))).toContain(
      "file_owned_elsewhere 1.2: The folder mm holds mm/slab, the folder of the nested invention of node 1.1. Choose a folder that does not hold it,",
    );
  });

  it("refuses a folder in which another node plans or built a file, naming both", () => {
    expect(said(os(), "1.2.2", nested("kernel"))).toBe(
      "file_owned_elsewhere 1.2.2: The folder kernel cannot hold a nested invention: node 1.2.1 owns kernel/kmain.c inside it. Choose a folder in which no node of this tree has a file, or reopen node 1.2.1 and plan that file elsewhere.",
    );
    // tests/kmain.test.c is planned and not built; lib/string.c is built and not planned.
    expect(said(os(), "1.2.2", nested("tests"))).toContain(
      "file_owned_elsewhere 1.2.2: The folder tests cannot hold a nested invention: node 1.2.1 owns tests/kmain.test.c inside it.",
    );
    expect(said(os(), "1.2.2", nested("lib"))).toContain(
      "node 1.2.1 owns lib/string.c inside it.",
    );
  });

  it("compares another node's files with the folder by whole segments", () => {
    for (const path of ["kern", "kernel/kmain", "lib2"])
      expect(said(os(), "1.2.2", nested(path)), path).toBe("ok");
  });

  it("never compares a node with itself", () => {
    expect(said(os(), "1.1", nested("mm"))).toBe("ok");
    expect(said(os(), "1.2.1", nested("kernel"))).toBe("ok");
  });
});

describe("any other buildable decision", () => {
  it("passes in a tree with no nested leaf", () => {
    const files = ["mm/src/pfa.c", "mm/tests/pfa.test.c"];
    expect(check(plain(), "1.1", { ...unit, files })).toEqual(ok(null));
    expect(said(plain(), "1.2.2", { ...unit, files, mounts })).toBe("ok");
  });

  it("refuses a planned file inside another node's nested folder", () => {
    const files = ["kernel/vm.c", "./mm/src/pfa.c"];
    expect(said(os(), "1.2.2", { ...unit, files })).toBe(
      "file_owned_elsewhere 1.2.2: The planned file ./mm/src/pfa.c lies inside mm, the folder of the nested invention of node 1.1. Plan a file outside mm, or put this work into that invention.",
    );
  });

  it("passes files outside the folder, by whole segments, and a leaf with no files", () => {
    const files = ["mm2/pfa.c", "kernel/mm/pfa.c", "mm.c"];
    const asked = { ...unit, files, depends_on: ["1.1"] };
    expect(said(os(), "1.2.2", asked)).toBe("ok");
    expect(said(os(), "1.2.2", { ...unit, existing })).toBe("ok");
  });

  it("names the innermost folder when an old ledger nests two", () => {
    const old = tree(nestedNode("1.1", "mm"), nestedNode("1.2.1", "mm/slab"));
    const files = ["mm/slab/slab.c"];
    expect(said(old, "1.2.2", { ...unit, files })).toContain(
      "lies inside mm/slab, the folder of the nested invention of node 1.2.1.",
    );
  });

  it("is not blocked by an old nested leaf whose folder is the workspace itself", () => {
    const files = ["src/a.c"];
    expect(said(beside("."), "1.2", { ...unit, files })).toBe("ok");
    expect(said(beside("."), "1.2", nested("mm"))).toBe("ok");
  });

  it("never compares a node with itself", () => {
    const files = ["mm/src/pfa.c"];
    expect(said(os(), "1.1", { ...unit, files })).toBe("ok");
  });
});

describe("the order of the checks", () => {
  it("names existing with a link before a relative catalog", () => {
    const relative = { ...reuses, catalog: "c.jsonl" };
    const asked = { ...unit, existing, reuses: relative };
    expect(said(plain(), "1.1", asked)).toContain("is an existing leaf; ");
  });

  it("names the folder problem, then the dependency, then what the folder holds", () => {
    const answer = (path: string): string =>
      said(os(), "1.2.2", { ...nested(path), depends_on: ["1.1"] });
    expect(answer(".ia")).toContain("not_buildable 1.2.2: ");
    // mm is the folder of node 1.1's nested invention; node 1.2.1 has files in kernel.
    expect(answer("mm")).toContain("invalid_dependency 1.2.2: ");
    expect(answer("kernel")).toContain("invalid_dependency 1.2.2: ");
  });

  it("names another nested folder before a file a node owns in it", () => {
    const old = tree(nestedNode("1.1", "kernel"));
    expect(said(old, "1.2.2", nested("kernel"))).toContain(
      "The folder kernel is already the folder of the nested invention of node 1.1.",
    );
  });

  it("normalizes another node's file before it compares", () => {
    const dotted = node("1.2.1", { ...unit, files: ["./kernel/kmain.c"] });
    const ledger = tree(open("1.1"), dotted);
    expect(said(ledger, "1.2.2", nested("kernel"))).toContain(
      "node 1.2.1 owns ./kernel/kmain.c inside it.",
    );
  });

  it("treats an invention source with no path as an ordinary existing leaf", () => {
    const asked = { ...unit, existing: { source: { kind: "invention" } } };
    expect(said(os(), "1.2.2", asked)).toBe("ok");
    const files = ["mm/a.c"];
    expect(said(os(), "1.2.2", { ...asked, files })).toContain(
      "file_owned_elsewhere 1.2.2: The planned file mm/a.c lies inside mm,",
    );
  });
});
