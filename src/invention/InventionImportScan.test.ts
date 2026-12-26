import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { orderUnits } from "../domain/invention/inventionDependencyGraph.js";
import { scanInventionImports } from "./InventionImportScan.js";

const scan = async (
  files: Record<string, string>,
  paths?: string[],
  options?: { readonly valueOnly?: boolean },
) => {
  const dir = await createTestTempDirectory("rea-invention-");
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  const result = await scanInventionImports(
    dir,
    paths ?? Object.keys(files),
    "op",
    options,
  );
  if (!result.ok) throw new Error("expected success");
  return result.value;
};

describe("kernel driver imports", () => {
  it("looks in drivers only when the kernel flags add that include directory", async () => {
    const files = {
      "tests/boot_uart.c": '#include "uart.h"',
      "drivers/uart.h": "",
      "drivers/uart.c": "",
    };
    const paths = ["tests/boot_uart.c"];
    const ordinary = await scan(files, paths);
    expect(ordinary.get("tests/boot_uart.c")).toEqual([]);
    const kernel = await scan(
      {
        ...files,
        Makefile: "KCFLAGS = -Isrc -Iarch -Idrivers\n",
      },
      paths,
    );
    expect(kernel.get("tests/boot_uart.c")).toEqual([
      "drivers/uart.h",
      "drivers/uart.c",
    ]);
  });
});

describe("scanInventionImports", () => {
  it("collects every relative syntax", async () => {
    const body = [
      'import a from "./a.js";',
      'import { b } from "./b";',
      'export * from "./c";',
      'export { d } from "../d";',
      'import "./e";',
      'const f = await import("./f");',
      'const g = require("./g");',
    ].join("\n");
    const map = await scan({ "src/x.ts": body });
    expect(map.get("src/x.ts")).toEqual([
      "src/a.js",
      "src/b",
      "src/c",
      "d",
      "src/e",
      "src/f",
      "src/g",
    ]);
  });

  it("maps .js, .mjs and .cjs to .ts, .mts and .cts only when they exist", async () => {
    const map = await scan(
      {
        "m/a.ts": "",
        "m/b.mts": "",
        "m/c.cts": "",
        "m/d.js": "",
        "m/main.ts":
          'import "./a.js"; import "./b.mjs"; import "./c.cjs"; import "./d.js"; import "./gone.js";',
      },
      ["m/main.ts"],
    );
    expect(map.get("m/main.ts")).toEqual([
      "m/a.ts",
      "m/b.mts",
      "m/c.cts",
      "m/d.js",
      "m/gone.js",
    ]);
  });

  it("ignores bare specifiers, deduplicates, and skips escapes", async () => {
    const map = await scan({
      "a/x.js":
        'import fs from "node:fs"; import z from "zod"; import "./y"; import "./y"; import "../../outside";',
    });
    expect(map.get("a/x.js")).toEqual(["a/y"]);
  });

  it("keeps type-only imports by default, for test discovery and the import audit", async () => {
    const map = await scan({
      "s/node.ts": 'import { attemptsFor } from "./attempts.js";',
      "s/attempts.ts": 'import type { PlanSite } from "./node.js";',
    });
    expect(map.get("s/attempts.ts")).toEqual(["s/node.ts"]);
  });

  it("leaves type-only imports out with valueOnly, so a type back-edge makes no cycle", async () => {
    const files = {
      "s/node.ts": 'import { attemptsFor } from "./attempts.js";',
      "s/attempts.ts": 'import type { PlanSite } from "./node.js";',
    };
    const map = await scan(files, undefined, { valueOnly: true });
    expect(map.get("s/node.ts")).toEqual(["s/attempts.ts"]);
    expect(map.get("s/attempts.ts")).toEqual([]);
    const units = orderUnits(
      [
        { path: "s/node.ts", loc: 120 },
        { path: "s/attempts.ts", loc: 131 },
      ],
      map,
    );
    expect(units.units.map((u) => u.paths)).toEqual([
      ["s/attempts.ts"],
      ["s/node.ts"],
    ]);
    const mixed = await scan(
      {
        ...files,
        "s/attempts.ts": 'import { type PlanSite, x } from "./node.js";',
      },
      undefined,
      { valueOnly: true },
    );
    expect(mixed.get("s/attempts.ts")).toEqual(["s/node.ts"]);
  });

  it("maps non-code files to an empty list", async () => {
    const map = await scan({ "a/readme.md": 'import "./x";', "b.json": "{}" });
    expect(map.get("a/readme.md")).toEqual([]);
    expect(map.get("b.json")).toEqual([]);
  });

  it("refuses unreadable and escaping paths", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const outside = await createTestTempDirectory("rea-invention-out-");
    await writeFile(join(outside, "o.ts"), "");
    await symlink(join(outside, "o.ts"), join(dir, "link.ts"));
    for (const path of ["missing.ts", "../o.ts", "link.ts"]) {
      const result = await scanInventionImports(dir, [path], "op");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error._tag).toBe("AnalysisInputError");
    }
  });

  it("resolves Python relative and absolute imports that exist", async () => {
    const map = await scan(
      {
        "pkg/main.py": "import util.helpers\nfrom .sib import x\nimport os\n",
        "pkg/sib.py": "",
        "util/helpers.py": "",
      },
      ["pkg/main.py"],
    );
    expect(map.get("pkg/main.py")).toEqual(["util/helpers.py", "pkg/sib.py"]);
  });

  it("resolves Go module imports to non-test files of the directory", async () => {
    const map = await scan(
      {
        "go.mod": "module example.com/app\n\ngo 1.22\n",
        "cmd/main.go":
          'package main\nimport (\n  "fmt"\n  "example.com/app/lib"\n)\n',
        "lib/a.go": "package lib",
        "lib/b.go": "package lib",
        "lib/a_test.go": "package lib",
        "lib/notes.txt": "",
      },
      ["cmd/main.go"],
    );
    expect(map.get("cmd/main.go")).toEqual(["lib/a.go", "lib/b.go"]);
  });

  it("resolves Rust mod and crate paths", async () => {
    const map = await scan(
      {
        "src/main.rs": "mod util;\nuse crate::deep::Thing;\nuse std::fmt;\n",
        "src/util.rs": "",
        "src/deep/mod.rs": "",
      },
      ["src/main.rs"],
    );
    expect(map.get("src/main.rs")).toEqual(["src/util.rs", "src/deep/mod.rs"]);
  });
});
