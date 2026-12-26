import { describe, expect, it } from "vitest";
import { groupSourceEntries } from "./inventionSourceTrie.js";

describe("groupSourceEntries", () => {
  it("returns an empty root for no entries", () => {
    expect(groupSourceEntries([])).toEqual({
      name: ".",
      path: ".",
      loc: 0,
      file: false,
      children: [],
    });
  });

  it("nests files under directories and sums loc upward", () => {
    const root = groupSourceEntries([
      { path: "a.ts", loc: 5 },
      { path: "src/x.ts", loc: 10 },
      { path: "src/y.ts", loc: 20 },
      { path: "lib/z.ts", loc: 1 },
    ]);
    expect(root.loc).toBe(36);
    const src = root.children.find((c) => c.name === "src");
    expect(src).toMatchObject({ path: "src", loc: 30, file: false });
    expect(src?.children.map((c) => c.path)).toEqual(["src/x.ts", "src/y.ts"]);
    expect(src?.children[0]).toMatchObject({
      file: true,
      loc: 10,
      children: [],
    });
  });

  it("sorts children by name", () => {
    const root = groupSourceEntries([
      { path: "b.ts", loc: 1 },
      { path: "a/q.ts", loc: 1 },
      { path: "a/b.ts", loc: 1 },
      { path: "C.ts", loc: 1 },
    ]);
    expect(root.children.map((c) => c.name)).toEqual(["C.ts", "a", "b.ts"]);
    expect(root.children[1]?.children.map((c) => c.name)).toEqual([
      "b.ts",
      "q.ts",
    ]);
  });

  it("collapses a directory whose only child is a directory", () => {
    const root = groupSourceEntries([
      { path: "a/b/c/x.ts", loc: 3 },
      { path: "a/b/c/y.ts", loc: 4 },
    ]);
    expect(root.name).toBe(".");
    expect(root.children).toHaveLength(1);
    expect(root.children[0]).toMatchObject({
      name: "a/b/c",
      path: "a/b/c",
      loc: 7,
    });
    expect(root.children[0]?.children.map((c) => c.path)).toEqual([
      "a/b/c/x.ts",
      "a/b/c/y.ts",
    ]);
  });

  it("does not collapse a directory that also holds a file or several directories", () => {
    const root = groupSourceEntries([
      { path: "a/f.ts", loc: 1 },
      { path: "a/b/x.ts", loc: 1 },
      { path: "m/n/x.ts", loc: 1 },
      { path: "m/o/x.ts", loc: 1 },
    ]);
    expect(root.children.map((c) => c.name)).toEqual(["a", "m"]);
    expect(root.children[0]?.children.map((c) => c.name)).toEqual([
      "b",
      "f.ts",
    ]);
  });

  it("does not collapse a directory into a single file child", () => {
    const root = groupSourceEntries([{ path: "a/x.ts", loc: 2 }]);
    expect(root.children[0]).toMatchObject({ name: "a", file: false });
    expect(root.children[0]?.children[0]).toMatchObject({
      name: "x.ts",
      file: true,
    });
  });

  it("merges duplicate paths and ignores empty and dot segments", () => {
    const root = groupSourceEntries([
      { path: "./a//x.ts", loc: 2 },
      { path: "a/x.ts", loc: 3 },
    ]);
    expect(root.loc).toBe(5);
    expect(root.children[0]?.children).toHaveLength(1);
    expect(root.children[0]?.children[0]).toMatchObject({
      path: "a/x.ts",
      loc: 5,
    });
  });

  it("handles Unicode names and a large input", () => {
    const entries = Array.from({ length: 10_000 }, (_, i) => ({
      path: `d${i % 100}/f${i}.ts`,
      loc: 1,
    }));
    const root = groupSourceEntries([
      ...entries,
      { path: "日本/ファイル.ts", loc: 1 },
    ]);
    expect(root.loc).toBe(10_001);
    expect(root.children).toHaveLength(101);
  });

  it("does not mutate its input", () => {
    const entries = [
      { path: "b/x.ts", loc: 1 },
      { path: "a/y.ts", loc: 1 },
    ];
    const copy = structuredClone(entries);
    groupSourceEntries(entries);
    expect(entries).toEqual(copy);
  });
});
