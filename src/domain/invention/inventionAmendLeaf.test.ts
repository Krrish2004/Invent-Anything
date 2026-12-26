import { describe, expect, it } from "vitest";
import {
  ASSEMBLER,
  FORMS,
  LOWERING,
  built,
  decided,
  nodeOf,
  unit,
} from "./inventionAmend.fixture.js";
import {
  builtLeafDecision,
  leafPaths,
  plainPath,
  refuseOwnedElsewhere,
  refuseUnrunnable,
  unlisted,
} from "./inventionAmendLeaf.js";
import type { InventionDecision, InventionNode } from "./inventionLedger.js";
import { startInvention } from "./inventionUnderstanding.js";

const sha = "c".repeat(64);
const sources = [{ basis: "observed" as const, reference: "r" }];
/** The Forms leaf of the decided tree with another decision in its place. */
const formsWith = (decision: InventionDecision): InventionNode => ({
  ...nodeOf(decided(), FORMS),
  decision,
});

describe("plainPath and unlisted", () => {
  it("drops every leading ./ and nothing else", () => {
    expect(plainPath("./src/a.c")).toBe("src/a.c");
    expect(plainPath("././a.c")).toBe("a.c");
    expect(plainPath("src/./a.c")).toBe("src/./a.c");
  });

  it("keeps what the known list lacks, once and as written", () => {
    const added = ["./a.c", "b.c", "b.c", "./c.c", "c.c"];
    expect(unlisted(["a.c"], added)).toEqual(["b.c", "./c.c"]);
    expect(unlisted([], [])).toEqual([]);
  });
});

describe("builtLeafDecision", () => {
  it("gives the decision of a leaf that IA builds, built or not", () => {
    for (const ledger of [decided(), built()]) {
      const node = nodeOf(ledger, FORMS);
      const result = builtLeafDecision(node, "amended");
      expect(result.ok && result.value).toBe(node.decision);
    }
  });

  it("refuses every other node and says what it is", () => {
    const start = startInvention("Compiler", "Compile C to assembly.");
    const fact = formsWith({ kind: "atomic_fact", statement: "s", sources });
    const blocked = formsWith({
      kind: "blocked",
      constraint: "c",
      unblock_condition: null,
    });
    const mounted = formsWith({
      ...unit([]),
      mounts: { workspace: "/other", node_id: "1", digest: sha },
    });
    const reused = formsWith({
      ...unit(["src/ir.h"]),
      reuses: { catalog: "/srv/catalog.jsonl", entry_id: sha },
    });
    const cases: [InventionNode, string][] = [
      [nodeOf(start, "1"), "undecided"],
      [nodeOf(decided(), "1.1"), "a split"],
      [fact, "an atomic fact"],
      [blocked, "blocked"],
      [nodeOf(decided(), ASSEMBLER), "an existing leaf"],
      [mounted, "a mounted leaf"],
      [reused, "a leaf reused from a catalog"],
    ];
    for (const [node, what] of cases) {
      const result = builtLeafDecision(node, "amended");
      expect(!result.ok && result.error).toEqual({
        rule: "not_buildable",
        node_id: node.node_id,
        message: `Node ${node.node_id} is ${what}; only a buildable leaf that IA builds can be amended.`,
      });
    }
  });

  it("names the move that was refused", () => {
    const split = nodeOf(decided(), "1.1");
    const result = builtLeafDecision(split, "split in place");
    expect(!result.ok && result.error.message).toBe(
      "Node 1.1 is a split; only a buildable leaf that IA builds can be split in place.",
    );
  });
});

describe("leafPaths", () => {
  it("lists the planned files, then the build's files and test files, each once", () => {
    expect(leafPaths(nodeOf(built(), FORMS))).toEqual([
      "src/ir.h",
      "src/ir.c",
      "tests/test_ir.c",
    ]);
  });

  it("lists only the planned files of a leaf without a build, and nothing for a split", () => {
    expect(leafPaths(nodeOf(decided(), FORMS))).toEqual(["src/ir.h"]);
    expect(leafPaths(nodeOf(decided(unit([])), FORMS))).toEqual([]);
    expect(leafPaths(nodeOf(built(), "1.1"))).toEqual([]);
  });
});

describe("refuseOwnedElsewhere", () => {
  it("refuses a path that another node plans and names the owner", () => {
    const result = refuseOwnedElsewhere(decided(), FORMS, ["src/lower.c"]);
    expect(!result.ok && result.error).toEqual({
      rule: "file_owned_elsewhere",
      node_id: FORMS,
      message:
        "Path src/lower.c belongs to node 1.2.1; give this leaf only paths that no other node plans or built.",
    });
  });

  it("refuses a path that another node built without planning it", () => {
    const path = ["src/new.c", "src/lower_util.c"];
    const result = refuseOwnedElsewhere(built(), FORMS, path);
    expect(!result.ok && result.error.rule).toBe("file_owned_elsewhere");
    expect(!result.ok && result.error.message).toContain(
      "Path src/lower_util.c belongs to node 1.2.1",
    );
    expect(refuseOwnedElsewhere(decided(), FORMS, path).ok).toBe(true);
  });

  it("finds the owner of a path written with a leading ./", () => {
    const result = refuseOwnedElsewhere(built(), FORMS, ["./src/tok.h"]);
    expect(!result.ok && result.error.message).toContain(
      "Path ./src/tok.h belongs to node 1.1.1",
    );
  });

  it("accepts the node's own paths, free paths and an empty list", () => {
    const own = ["src/ir.h", "src/ir.c", "src/free.c"];
    expect(refuseOwnedElsewhere(built(), FORMS, own).ok).toBe(true);
    expect(refuseOwnedElsewhere(built(), LOWERING, []).ok).toBe(true);
  });
});

describe("refuseUnrunnable", () => {
  it("accepts no command and a command of separate words", () => {
    expect(refuseUnrunnable(FORMS, undefined).ok).toBe(true);
    expect(refuseUnrunnable(FORMS, ["make", "test"]).ok).toBe(true);
  });

  it("refuses a whole command in one word and a command that starts with a test file", () => {
    const one = refuseUnrunnable(FORMS, ["make test"]);
    expect(!one.ok && one.error.rule).toBe("not_buildable");
    expect(!one.ok && one.error.node_id).toBe(FORMS);
    expect(!one.ok && one.error.message).toContain("holds a whole command");
    const file = refuseUnrunnable(FORMS, ["tests/ir.test.js"]);
    expect(!file.ok && file.error.message).toContain("starts with the test");
  });
});
