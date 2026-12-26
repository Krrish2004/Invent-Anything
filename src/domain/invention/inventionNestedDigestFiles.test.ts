import { describe, expect, it } from "vitest";
import type { InventionNode } from "./inventionLedger.js";
import {
  nestedPinnedLeaves,
  nestedProgress,
  nestedRecordedFiles,
} from "./inventionNestedDigest.js";
import {
  aBuild,
  bBuild,
  built,
  glued,
  hex,
  joined,
  ledgerOf,
  node,
  pair,
  pinBuild,
  pinned,
  regrouped,
  two,
  unit,
  zod,
} from "./inventionNestedDigest.fixture.js";
import { startInvention } from "./inventionUnderstanding.js";

describe("nestedRecordedFiles", () => {
  it("lists build files and test files sorted by path", () => {
    expect(nestedRecordedFiles(pair())).toStrictEqual([
      { path: "src/a.c", sha256: hex("a") },
      { path: "src/b.c", sha256: hex("b") },
      { path: "tests/a.c", sha256: hex("1") },
    ]);
    expect(nestedRecordedFiles(regrouped())).toEqual(
      nestedRecordedFiles(pair()),
    );
  });

  it("keeps one entry per path, the one of the older build", () => {
    const check = "tests/check.h";
    const first = built(2, { "src/a.c": hex("a") }, { [check]: hex("1") });
    const second = built(3, { "src/b.c": hex("b") }, { [check]: hex("2") });
    const expected = [
      { path: "src/a.c", sha256: hex("a") },
      { path: "src/b.c", sha256: hex("b") },
      { path: check, sha256: hex("1") },
    ];
    expect(nestedRecordedFiles(two(first, second))).toStrictEqual(expected);
    expect(nestedRecordedFiles(two(second, first))).toStrictEqual(expected);
  });

  it("skips a build that did not pass and a node with no build", () => {
    const failed = { ...bBuild(), passed: false };
    expect(nestedRecordedFiles(two(aBuild(), failed))).toStrictEqual([
      { path: "src/a.c", sha256: hex("a") },
      { path: "tests/a.c", sha256: hex("1") },
    ]);
    expect(nestedRecordedFiles(two(null, null))).toEqual([]);
  });

  it("lists the files of a split that has integration tests", () => {
    const files = nestedRecordedFiles(glued("tests"));
    expect(files.map((file) => file.path)).toEqual([
      "src/a.c",
      "src/b.c",
      "src/glue.c",
      "tests/a.c",
      "tests/glue.c",
    ]);
  });

  it("leaves out the build a split without integration tests kept", () => {
    expect(nestedRecordedFiles(glued("none"))).toEqual(
      nestedRecordedFiles(pair()),
    );
  });
});

describe("nestedPinnedLeaves", () => {
  it("lists the leaves that name existing software and recorded a pin", () => {
    // A pinned nested leaf of the nested invention; plain objects, cast as design section 5 says.
    const mm = { kind: "invention", path: "mm" };
    const grandchild = {
      ...pinned("1.2.2", 5, hex("e")),
      decision: { ...unit, existing: { source: mm } },
    } as unknown as InventionNode;
    const ledger = ledgerOf(
      node("1", joined),
      pinned("1.1", 2, hex("d")),
      node("1.2", joined),
      node("1.2.1", unit, aBuild()),
      grandchild,
    );
    expect(nestedPinnedLeaves(ledger)).toEqual([
      { node_id: "1.1", source: zod, digest: hex("d") },
      { node_id: "1.2.2", source: mm, digest: hex("e") },
    ]);
  });

  it("skips an existing leaf with no pin yet and a pin with no existing source", () => {
    const unpinned = node("1.1", { ...unit, existing: { source: zod } });
    const stray = node("1.2", unit, pinBuild(2, hex("d")));
    const ledger = ledgerOf(node("1", joined), unpinned, stray);
    expect(nestedPinnedLeaves(ledger)).toEqual([]);
  });
});

describe("nestedProgress", () => {
  it("counts the complete leaves and names the phase", () => {
    const done = nestedProgress(pair());
    const half = nestedProgress(two(aBuild(), null));
    const fresh = nestedProgress(startInvention("n", "g"));
    const withFact = nestedProgress(regrouped());
    expect(done).toBe("2 of 2 leaves complete, phase complete");
    expect(half).toBe("1 of 2 leaves complete, phase building");
    expect(fresh).toBe("0 of 1 leaves complete, phase decomposing");
    expect(withFact).toBe("3 of 3 leaves complete, phase complete");
  });

  it("reads the statuses it is given", () => {
    const text = nestedProgress(pair(), new Map());
    expect(text).toBe("0 of 2 leaves complete, phase blocked");
  });
});
