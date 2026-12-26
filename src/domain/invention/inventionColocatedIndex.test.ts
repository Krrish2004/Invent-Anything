import { describe, expect, it } from "vitest";

import {
  colocatedIndex,
  colocatedTestsFrom,
} from "./inventionColocatedIndex.js";
import { discoverTests } from "./inventionTestDiscovery.js";

const tests = [
  "src/a.test.ts",
  "src/a.spec.mjs",
  "src/b.test.ts",
  "src/sub/a.test.ts",
  "pkg/test_mod.py",
  "pkg/mod_test.py",
  "go/x_test.go",
  "test/helper.js",
];

describe("colocatedIndex", () => {
  it("finds the same colocated tests as discoverTests without imports", () => {
    const index = colocatedIndex(tests);
    for (const files of [
      ["src/a.ts"],
      ["src/a.ts", "src/b.ts"],
      ["src/sub/a.ts"],
      ["pkg/mod.py"],
      ["go/x.go"],
      ["src/none.ts"],
      [],
    ])
      expect(colocatedTestsFrom(index, files)).toEqual(
        discoverTests(files, tests, new Map()),
      );
  });

  it("gives sorted, unique paths", () => {
    const index = colocatedIndex([...tests, "src/a.test.ts"]);
    expect(colocatedTestsFrom(index, ["src/a.ts", "src/a.ts"])).toEqual([
      "src/a.spec.mjs",
      "src/a.test.ts",
    ]);
  });
});
