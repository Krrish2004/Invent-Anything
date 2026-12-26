import { describe, expect, it } from "vitest";
import {
  colocatedKeyOfFile,
  colocatedKeysOfTest,
  discoverTestsThroughImporters,
  isExclusiveRun,
  discoverTests,
  isTestFile,
  runnerCommand,
} from "./inventionTestDiscovery.js";

describe("isTestFile", () => {
  it.each([
    "src/a.test.ts",
    "src/a.test.tsx",
    "src/a.test.js",
    "src/a.test.mjs",
    "src/a.spec.ts",
    "pkg/test_a.py",
    "pkg/a_test.py",
    "pkg/a_test.go",
    "x/__tests__/a.ts",
    "x/__tests__/deep/a.jsx",
    "x/test/a.js",
    "crate/tests/integration.rs",
    "tests/test_fmt.c",
    "pkg/tests/test_fmt.c",
    "tests/boot_serial.c",
    "tests/boot_idt_stubs.c",
  ])("recognizes %s", (path) => {
    expect(isTestFile(path)).toBe(true);
  });

  it.each([
    "src/a.ts",
    "src/testing.ts",
    "src/latest/a.ts",
    "a_test.txt",
    "tests/helper.ts",
    "tests/fixtures/golden/generate.ts",
    "x/test/data.json",
    "x/test/helpers/a.js",
    "x/__tests__/data.json",
    "crate/tests/common/mod.rs",
    "tests/conftest.py",
    "tests/check.h",
    "tests/boot_serial.expect",
    "tests/boot_kernel.expect",
    "tests/boot_my-uart.c",
    "tests/boot_kernel.c",
    "pkg/tests/boot_x.c",
    "arch/boot_x.c",
  ])("rejects %s", (path) => {
    expect(isTestFile(path)).toBe(false);
  });
});

describe("discoverTests", () => {
  const tests = [
    "src/a.test.ts",
    "src/a.spec.mjs",
    "src/b.test.ts",
    "lib/test_m.py",
    "lib/m_test.py",
    "lib/other/test_m.py",
    "go/x_test.go",
    "tests/e2e.test.ts",
  ];

  it("finds colocated tests, sorted and unique", () => {
    expect(
      discoverTests(
        ["src/a.ts", "src/a.ts", "lib/m.py", "go/x.go"],
        tests,
        new Map(),
      ),
    ).toEqual([
      "go/x_test.go",
      "lib/m_test.py",
      "lib/test_m.py",
      "src/a.spec.mjs",
      "src/a.test.ts",
    ]);
  });

  it("adds tests whose imports include a file", () => {
    const imports = new Map([
      ["tests/e2e.test.ts", ["src/a.ts"]],
      ["src/b.test.ts", ["src/zzz.ts"]],
    ]);
    expect(discoverTests(["src/a.ts"], tests, imports)).toEqual([
      "src/a.spec.mjs",
      "src/a.test.ts",
      "tests/e2e.test.ts",
    ]);
  });

  it("returns nothing when nothing matches", () => {
    expect(discoverTests(["src/c.ts"], tests, new Map())).toEqual([]);
  });
});

describe("runnerCommand", () => {
  const runner = {
    command: ["npx", "vitest", "run"],
    focused_command: ["npm", "run", "focus", "--"],
    focused_pattern: "e2e",
  };

  it("uses the focused command when a test matches", () => {
    expect(runnerCommand(runner, ["a.test.ts", "tests/e2e.test.ts"])).toEqual([
      "npm",
      "run",
      "focus",
      "--",
      "a.test.ts",
      "tests/e2e.test.ts",
    ]);
  });

  it("uses the plain command otherwise", () => {
    expect(runnerCommand(runner, ["a.test.ts"])).toEqual([
      "npx",
      "vitest",
      "run",
      "a.test.ts",
    ]);
  });

  it("ignores a missing or invalid pattern", () => {
    expect(runnerCommand({ command: ["t"] }, ["e2e"])).toEqual(["t", "e2e"]);
    expect(runnerCommand({ ...runner, focused_pattern: "(" }, ["e2e"])).toEqual(
      ["npx", "vitest", "run", "e2e"],
    );
  });
});

describe("isExclusiveRun", () => {
  const runner = {
    command: ["npm", "run", "test:local", "--"],
    focused_command: ["npm", "run", "test:focused", "--"],
  };
  const local = ["npm", "run", "test:local", "--", "a.test.ts"];
  const focused = ["npm", "run", "test:focused", "--", "b.test.ts"];

  it("marks nothing exclusive without the setting or a runner", () => {
    expect(isExclusiveRun(undefined, focused)).toBe(false);
    expect(isExclusiveRun(runner, focused)).toBe(false);
  });

  it("marks only the focused command for focused", () => {
    const only = { ...runner, exclusive: "focused" as const };
    expect(isExclusiveRun(only, focused)).toBe(true);
    expect(isExclusiveRun(only, local)).toBe(false);
    expect(
      isExclusiveRun({ command: ["t"], exclusive: "focused" }, ["t"]),
    ).toBe(false);
  });

  it("marks every runner command for all, and nothing else", () => {
    const all = { ...runner, exclusive: "all" as const };
    expect([isExclusiveRun(all, focused), isExclusiveRun(all, local)]).toEqual([
      true,
      true,
    ]);
    expect(isExclusiveRun(all, ["make", "test"])).toBe(false);
    expect(isExclusiveRun(all, ["npm", "run"])).toBe(false);
  });
});

describe("discoverTestsThroughImporters", () => {
  const tests = ["src/facade.test.ts", "src/other.test.ts"];
  const testImports = new Map([["src/facade.test.ts", ["src/facade.ts"]]]);
  const sources = new Map([
    ["src/facade.ts", ["src/helper.ts"]],
    ["src/helper.ts", ["src/deep.ts"]],
    ["src/deep.ts", ["src/deeper.ts"]],
  ]);
  const find = (files: string[], imports = sources) =>
    discoverTestsThroughImporters(files, tests, testImports, imports);

  it("keeps a file's own tests when it has them", () => {
    expect(find(["src/other.ts"])).toEqual(["src/other.test.ts"]);
  });

  it("uses the importers' tests one and two hops away", () => {
    expect(find(["src/helper.ts"])).toEqual(["src/facade.test.ts"]);
    expect(find(["src/deep.ts"])).toEqual(["src/facade.test.ts"]);
  });

  it("stops after two hops and without importers", () => {
    expect(find(["src/deeper.ts"])).toEqual([]);
    expect(find(["src/alone.ts"])).toEqual([]);
  });

  it("terminates on an import cycle", () => {
    const cycle = new Map([
      ["src/a.ts", ["src/b.ts"]],
      ["src/b.ts", ["src/a.ts"]],
    ]);
    expect(find(["src/a.ts"], cycle)).toEqual([]);
  });
});

describe("kernel boot tests", () => {
  const tests = ["tests/boot_x.c", "tests/test_x.c"];
  const found = (file: string) =>
    discoverTests([file], tests, new Map<string, string[]>());

  it("keys a root boot test on hardware and host tool sources", () => {
    const key = colocatedKeysOfTest("tests/boot_x.c");
    expect(key).toContain(colocatedKeyOfFile("arch/x.S"));
    expect(key).toContain(colocatedKeyOfFile("drivers/x.h"));
    expect(key).toContain(colocatedKeyOfFile("tools/x.c"));
    expect(key).not.toContain(colocatedKeyOfFile("pkg/arch/x.c"));
  });

  it("has no key for a nested or badly named boot file", () => {
    expect(colocatedKeysOfTest("pkg/tests/boot_x.c")).toEqual([]);
    expect(colocatedKeysOfTest("tests/boot_my-uart.c")).toEqual([]);
    expect(colocatedKeysOfTest("tests/boot_x.expect")).toEqual([]);
  });

  it("discovers the boot test of root arch files and the host test of src", () => {
    expect(found("arch/x.c")).toEqual(["tests/boot_x.c"]);
    expect(found("arch/x.s")).toEqual(["tests/boot_x.c"]);
    expect(found("arch/x.h")).toEqual(["tests/boot_x.c"]);
    expect(found("drivers/x.c")).toEqual(["tests/boot_x.c"]);
    expect(found("tools/x.c")).toEqual(["tests/boot_x.c"]);
    expect(found("pkg/drivers/x.c")).toEqual([]);
    expect(found("src/x.c")).toEqual(["tests/test_x.c"]);
    expect(found("pkg/arch/x.c")).toEqual([]);
    expect(found("pkg/src/x.c")).toEqual([]);
  });

  it("agrees with the command builder on what a boot test is", () => {
    const make = { command: ["make", "-C", "k", "test"] };
    expect(runnerCommand(make, ["tests/boot_x.c"])).toEqual([
      "make",
      "-C",
      "k",
      "boot",
      "TEST=x",
    ]);
    for (const path of ["pkg/tests/boot_x.c", "tests/boot_my-uart.c"]) {
      expect(isTestFile(path), path).toBe(false);
      expect(runnerCommand(make, [path]).at(-1), path).toBe(path);
    }
  });
});
