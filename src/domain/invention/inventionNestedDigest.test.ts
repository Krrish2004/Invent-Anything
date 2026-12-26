import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { InventionLedger } from "./inventionLedger.js";
import { nestedDigest } from "./inventionNestedDigest.js";
import {
  aBuild,
  bBuild,
  built,
  fact,
  glued,
  hex,
  joined,
  ledgerOf,
  node,
  pair,
  pinned,
  regrouped,
  two,
  unit,
} from "./inventionNestedDigest.fixture.js";
import { startInvention } from "./inventionUnderstanding.js";

const sha256Of = (text: string): string =>
  createHash("sha256").update(text).digest("hex");
const withPin = (digest: string): InventionLedger =>
  ledgerOf(
    node("1", joined),
    node("1.1", unit, aBuild()),
    pinned("1.2", 3, digest),
  );

describe("nestedDigest", () => {
  it("is null while the root is not complete", () => {
    expect(nestedDigest(two(aBuild(), null))).toBeNull();
    expect(nestedDigest(startInvention("n", "g"))).toBeNull();
    expect(nestedDigest(pair(), new Map())).toBeNull();
  });

  it("is the sha256 of the sorted file lines and pin lines", () => {
    const ledger = ledgerOf(
      node("1", joined),
      node("1.1", joined),
      node("1.1.1", unit, bBuild()),
      pinned("1.1.2", 4, hex("d")),
      node("1.2", unit, aBuild()),
    );
    const lines = [
      `file:src/a.c:${hex("a")}`,
      `file:src/b.c:${hex("b")}`,
      `pin:${hex("d")}`,
    ];
    expect(nestedDigest(ledger)).toBe(sha256Of(lines.join("\n")));
  });

  it("stays the same when the same files sit under other node ids", () => {
    const digest = nestedDigest(pair());
    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(nestedDigest(regrouped())).toBe(digest);
  });

  it("does not depend on the order the nodes were built in", () => {
    const rebuilt = two({ ...aBuild(), build_id: 9 }, bBuild());
    expect(nestedDigest(rebuilt)).toBe(nestedDigest(pair()));
  });

  it("changes with the content or the path of a build file", () => {
    const digest = nestedDigest(pair());
    const moved = two(aBuild(), built(3, { "src/c.c": hex("b") }));
    expect(nestedDigest(pair(hex("c")))).not.toBe(digest);
    expect(nestedDigest(moved)).not.toBe(digest);
    expect(nestedDigest(moved)).not.toBeNull();
  });

  it("does not change with a test file", () => {
    const untested = two(built(2, { "src/a.c": hex("a") }), bBuild());
    expect(nestedDigest(pair(hex("b"), hex("2")))).toBe(nestedDigest(pair()));
    expect(nestedDigest(untested)).toBe(nestedDigest(pair()));
  });

  it("changes with a pin", () => {
    const digest = nestedDigest(withPin(hex("d")));
    const bare = ledgerOf(
      node("1", joined),
      node("1.1", unit, aBuild()),
      node("1.2", fact),
    );
    expect(nestedDigest(bare)).toBe(sha256Of(`file:src/a.c:${hex("a")}`));
    expect(digest).not.toBe(nestedDigest(bare));
    expect(nestedDigest(withPin(hex("e")))).not.toBe(digest);
  });

  it("counts a line that two nodes give once", () => {
    const twice = ledgerOf(
      node("1", joined),
      node("1.1", unit, aBuild()),
      node("1.2", joined),
      pinned("1.2.1", 3, hex("d")),
      pinned("1.2.2", 4, hex("d")),
    );
    expect(nestedDigest(twice)).toBe(nestedDigest(withPin(hex("d"))));
  });

  it("counts the build of a split with integration tests, not one a split without them kept", () => {
    const lines = [
      `file:src/a.c:${hex("a")}`,
      `file:src/b.c:${hex("b")}`,
      `file:src/glue.c:${hex("9")}`,
    ];
    expect(nestedDigest(glued("tests"))).toBe(sha256Of(lines.join("\n")));
    expect(nestedDigest(glued("none"))).toBe(nestedDigest(pair()));
  });
});
