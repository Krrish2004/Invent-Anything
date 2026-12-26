import { describe, expect, it } from "vitest";
import { inventionExistingSourceSchema } from "./inventionExistingSource.js";
import { inventInputSchema } from "./inventionInventRequests.js";
import {
  inventionNestedSourceSchema,
  NESTED_RUNNERS,
  nestedFolder,
  nestedPathProblem,
} from "./inventionNestedSource.js";

const accepts = (path: string): boolean =>
  inventionNestedSourceSchema.safeParse({ kind: "invention", path }).success;

describe("inventionNestedSourceSchema", () => {
  it.each([
    { kind: "invention", path: "mm" },
    { kind: "invention", path: "drivers/gpu", runner: "kernel" },
  ])("accepts %j", (source) => {
    expect(inventionNestedSourceSchema.parse(source)).toEqual(source);
  });

  it.each([
    { kind: "invention", path: "mm", extra: 1 },
    { kind: "invention", path: "/abs/mm" },
    { kind: "invention", path: "../mm" },
    { kind: "invention", path: "a/../../mm" },
    { kind: "invention", path: "  " },
    { kind: "invention", path: "mm", runner: "rust" },
    { kind: "invention" },
    { kind: "file", path: "mm" },
  ])("refuses %j", (bad) => {
    expect(inventionNestedSourceSchema.safeParse(bad).success).toBe(false);
  });

  it("accepts a path of 1024 characters and refuses a longer one", () => {
    expect(accepts("a".repeat(1024))).toBe(true);
    expect(accepts("a".repeat(1025))).toBe(false);
  });

  it("stays lenient: a folder the decide guard refuses still loads", () => {
    for (const path of [".", "./", ".ia", "build", "mm/node_modules", "a/./b"])
      expect(accepts(path), path).toBe(true);
  });

  it("applies the path rule of a file source and nothing stricter", () => {
    const sha256 = "b".repeat(64);
    const paths = ["mm", "./mm/", ".", ".git/x", "a b", " ", "", "/mm", ".."];
    const more = ["a/../b", "a/..", "..a/b", "a\\b", "a".repeat(1025)];
    for (const path of [...paths, ...more]) {
      const asFile = { kind: "file", path, sha256 };
      expect(accepts(path), path).toBe(
        inventionExistingSourceSchema.safeParse(asFile).success,
      );
    }
  });
});

describe("NESTED_RUNNERS", () => {
  it("names the runners of the invent request, so a runner added there is noticed", () => {
    expect([...NESTED_RUNNERS]).toEqual(
      inventInputSchema.shape.runner.unwrap().options,
    );
  });

  it("is the list of runners the schema accepts", () => {
    for (const runner of NESTED_RUNNERS) {
      const source = { kind: "invention", path: "mm", runner };
      expect(inventionNestedSourceSchema.parse(source)).toEqual(source);
    }
  });
});

describe("nestedFolder", () => {
  it.each([
    ["mm", "mm"],
    ["./mm", "mm"],
    ["mm/", "mm"],
    ["./drivers//gpu/", "drivers/gpu"],
    ["drivers/./gpu", "drivers/gpu"],
    ["a/../mm", "mm"],
    [".", "."],
    ["./", "."],
    ["", "."],
    ["a/..", "."],
    ["/", "/"],
    ["/abs/mm/", "/abs/mm"],
    ["../up/", "../up"],
  ])("turns %j into %j", (path, folder) => {
    expect(nestedFolder(path)).toBe(folder);
  });
});

describe("nestedPathProblem", () => {
  it.each([
    "mm",
    "./mm/",
    "drivers/gpu",
    "a/../mm",
    "my.part",
    "Build",
    "dist2",
  ])("accepts %j", (path) => {
    expect(nestedPathProblem(path)).toBeUndefined();
  });

  it.each([
    [".", "is the workspace itself"],
    ["", "is the workspace itself"],
    ["./", "is the workspace itself"],
    ["a/..", "is the workspace itself"],
    ["/abs/mm", "is absolute"],
    ["/", "is absolute"],
    ["../mm", "leads out of it"],
    ["..", "leads out of it"],
    ["a/../../mm", "leads out of it"],
    [".ia", 'has ".ia"'],
    ["mm/.git/x", 'has ".git"'],
    ["..mm", 'has "..mm"'],
    ["build", 'has "build"'],
    ["mm/dist", 'has "dist"'],
    ["coverage/mm", 'has "coverage"'],
    ["a/node_modules/b", 'has "node_modules"'],
  ])("refuses %j because it %s", (path, reason) => {
    expect(nestedPathProblem(path)).toContain(reason);
  });

  it("names the path as it was given, in one sentence", () => {
    expect(nestedPathProblem("./mm/../.ia/")).toBe(
      'The folder of a nested invention cannot have a segment that starts with a dot, but "./mm/../.ia/" has ".ia".',
    );
    expect(nestedPathProblem("out/build")).toBe(
      'The folder of a nested invention cannot have one of the segments build, dist, coverage, node_modules, but "out/build" has "build".',
    );
    expect(nestedPathProblem("./")).toBe(
      'A nested invention needs a folder of its own, but "./" is the workspace itself.',
    );
    expect(nestedPathProblem("/srv/mm")).toBe(
      'The folder of a nested invention must be a relative path inside the workspace, but "/srv/mm" is absolute.',
    );
    expect(nestedPathProblem("mm/../../os")).toBe(
      'The folder of a nested invention must lie inside the workspace, but "mm/../../os" leads out of it.',
    );
  });
});
