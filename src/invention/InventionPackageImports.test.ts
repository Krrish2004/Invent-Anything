import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  scanPackageImports,
  scanPackageImportsDetailed,
} from "./InventionPackageImports.js";
import { loadPackageIndex } from "./InventionPackageIndex.js";

const workspaceOf = async (files: Record<string, string>) => {
  const dir = await createTestTempDirectory("rea-invention-");
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  return dir;
};

const scan = async (files: Record<string, string>, paths: string[]) => {
  const dir = await workspaceOf(files);
  const result = await scanPackageImportsDetailed(dir, paths, "op");
  if (!result.ok) throw result.error;
  return result.value;
};

describe("scanPackageImports", () => {
  it("reads npm packages with lock versions, then declared ranges, skipping builtins and paths", async () => {
    const { imports, unresolved } = await scan(
      {
        "package.json": JSON.stringify({
          dependencies: { zod: "^4.0.0", "@a/b": "~1.2.3" },
          devDependencies: { vitest: "^2.0.0" },
        }),
        "package-lock.json": JSON.stringify({
          packages: { "node_modules/zod": { version: "4.1.5" } },
        }),
        "src/x.ts": [
          'import { z } from "zod";',
          'import b from "@a/b/deep/file";',
          'import fs from "node:fs";',
          'import p from "fs/promises";',
          'import { c } from "path";',
          'import "./local";',
          'import "ghost-pkg";',
          'const v = require("vitest");',
        ].join("\n"),
      },
      ["src/x.ts"],
    );
    expect(imports.get("src/x.ts")).toEqual([
      { ecosystem: "npm", name: "@a/b", version: "1.2.3" },
      { ecosystem: "npm", name: "vitest", version: "2.0.0" },
      { ecosystem: "npm", name: "zod", version: "4.1.5" },
    ]);
    expect(unresolved.get("src/x.ts")).toEqual(["ghost-pkg"]);
  });

  it("reads Python modules that are not local, from requirements and poetry.lock", async () => {
    const { imports } = await scan(
      {
        "requirements.txt": "requests==2.31.0\n# c\nnumpy>=1.26\n",
        "poetry.lock": '[[package]]\nname = "Flask"\nversion = "3.0.1"\n',
        "app/main.py":
          "import os\nimport requests, flask\nfrom numpy import array\nfrom . import sibling\nimport helper\nfrom pkg.sub import thing\n",
        "app/helper.py": "",
        "pkg/__init__.py": "",
        "pkg/sub.py": "",
      },
      ["app/main.py"],
    );
    expect(imports.get("app/main.py")).toEqual([
      { ecosystem: "pypi", name: "Flask", version: "3.0.1" },
      { ecosystem: "pypi", name: "numpy", version: "1.26" },
      { ecosystem: "pypi", name: "requests", version: "2.31.0" },
    ]);
  });

  it("reads Go imports outside the module and the standard library", async () => {
    const { imports } = await scan(
      {
        "go.mod":
          "module example.com/me/app\n\ngo 1.22\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n\tgolang.org/x/text v0.14.0 // indirect\n)\nrequire github.com/spf13/cobra v1.8.0\n",
        "main.go": `package main\nimport (\n\t"fmt"\n\t"example.com/me/app/util"\n\t"github.com/gin-gonic/gin/binding"\n\tcb "github.com/spf13/cobra"\n\t"github.com/unknown/lib"\n)\n`,
      },
      ["main.go"],
    );
    expect(imports.get("main.go")).toEqual([
      { ecosystem: "go", name: "github.com/gin-gonic/gin", version: "v1.9.1" },
      { ecosystem: "go", name: "github.com/spf13/cobra", version: "v1.8.0" },
    ]);
  });

  it("reads Rust use roots that are not crate, std or local modules, from Cargo.lock", async () => {
    const { imports, unresolved } = await scan(
      {
        "Cargo.toml":
          '[package]\nname = "me"\n[dependencies]\nserde = "1"\nrand_core = { version = "0.6" }\n',
        "Cargo.lock":
          '[[package]]\nname = "me"\nversion = "0.1.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.200"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n',
        "src/lib.rs":
          "mod inner;\nuse crate::inner::x;\nuse std::fmt;\nuse inner::y;\nuse serde::{Serialize, Deserialize};\nuse rand_core::RngCore;\nextern crate missing;\nuse core::mem;\n",
      },
      ["src/lib.rs"],
    );
    expect(imports.get("src/lib.rs")).toEqual([
      { ecosystem: "crates", name: "rand_core", version: "0.6" },
      { ecosystem: "crates", name: "serde", version: "1.0.200" },
    ]);
    expect(unresolved.get("src/lib.rs")).toEqual(["missing"]);
  });

  it("gives an empty list for non-code files and the plain map from the port form", async () => {
    const dir = await workspaceOf({ "notes.md": "import zod" });
    const result = await scanPackageImports(dir, ["notes.md"], "op");
    expect(result.ok && result.value.get("notes.md")).toEqual([]);
  });

  it("refuses a path outside the workspace and a missing file", async () => {
    const dir = await workspaceOf({ "a.ts": "" });
    expect((await scanPackageImports(dir, ["../x.ts"], "op")).ok).toBe(false);
    expect((await scanPackageImports(dir, ["gone.ts"], "op")).ok).toBe(false);
  });
});

describe("loadPackageIndex", () => {
  it("gives an empty index, without crashing, for invalid or absent manifests", async () => {
    const bad = await workspaceOf({
      "package.json": "{not json",
      "package-lock.json": "also not json",
      "pyproject.toml": "= nope [",
      "Cargo.toml": "= nope [",
    });
    const absent = await workspaceOf({});
    for (const dir of [bad, absent]) {
      const index = await loadPackageIndex(dir);
      expect(index.declared).toEqual([]);
      expect(index.find("npm", "left-pad")).toBeUndefined();
    }
  });

  it("skips a lock entry with a name but a non-string version, and one with a version but no name", async () => {
    const dir = await workspaceOf({
      "package-lock.json": JSON.stringify({
        packages: {
          "": { version: "9.9.9" },
          "node_modules/numeric": { version: 5 },
          "node_modules/missing": {},
          "node_modules/good": { version: "1.0.0" },
          "node_modules/a/node_modules/nested": { version: "2.0.0" },
        },
      }),
    });
    const index = await loadPackageIndex(dir);
    expect(index.find("npm", "numeric")).toBeUndefined();
    expect(index.find("npm", "missing")).toBeUndefined();
    expect(index.find("npm", "nested")).toBeUndefined();
    expect(index.find("npm", "good")?.version).toBe("1.0.0");
    expect(index.find("npm", "")).toBeUndefined();
  });

  it("reads the exact pinned version from requirements.txt", async () => {
    const dir = await workspaceOf({
      "requirements.txt": "plain==1.2.3\nranged>=1.0,==2.0\nloose>=3.1\n",
    });
    const index = await loadPackageIndex(dir);
    expect(index.find("pypi", "plain")?.version).toBe("1.2.3");
    expect(index.find("pypi", "ranged")?.version).toBe("2.0");
    expect(index.find("pypi", "loose")?.version).toBe("3.1");
  });
});
