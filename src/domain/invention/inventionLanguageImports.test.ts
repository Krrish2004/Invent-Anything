import { describe, expect, it } from "vitest";
import {
  candidatePaths,
  importSpecifiers,
  languageOf,
} from "./inventionLanguageImports.js";

describe("languageOf", () => {
  it("maps extensions to languages and ignores the rest", () => {
    for (const ext of ["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]) {
      expect(languageOf(`src/a.${ext}`)).toBe("typescript");
    }
    expect(languageOf("pkg/m.py")).toBe("python");
    expect(languageOf("cmd/main.go")).toBe("go");
    expect(languageOf("src/lib.rs")).toBe("rust");
    expect(languageOf("README.md")).toBeNull();
    expect(languageOf("Makefile")).toBeNull();
    expect(languageOf("dir.ts/file")).toBeNull();
  });
});

describe("importSpecifiers valueOnly", () => {
  const value = (text: string) =>
    importSpecifiers("typescript", text, { valueOnly: true });

  it("drops type-only imports and re-exports, single or multi-line", () => {
    const text = [
      `import type { A } from "./a.js";`,
      `import type D from "./d.js";`,
      `import type * as NS from "./ns.js";`,
      `export type { B } from "./b.js";`,
      `export type * from "./star.js";`,
      `import { type C, type E } from "./c.js";`,
      `import type {`,
      `  F,`,
      `  G,`,
      `} from "./multi.js";`,
      `import {`,
      `  type H,`,
      `  type I,`,
      `} from "./h.js";`,
    ].join("\n");
    expect(value(text)).toEqual([]);
  });

  it("keeps mixed, default, side-effect and value imports", () => {
    const text = [
      `import { a, type B } from "./mixed.js";`,
      `import d, { type E } from "./def.js";`,
      `import "./side.js";`,
      `import { v } from "./v.js";`,
      `export { w } from "./w.js";`,
      `import type { T } from "./t.js";`,
      `import type from "./type.js";`,
      `import {} from "./empty.js";`,
    ].join("\n");
    expect(value(text)).toEqual([
      "./mixed.js",
      "./def.js",
      "./side.js",
      "./v.js",
      "./w.js",
      "./type.js",
      "./empty.js",
    ]);
  });

  it("keeps type-only imports by default", () => {
    expect(
      importSpecifiers("typescript", `import type { A } from "./a.js";`),
    ).toEqual(["./a.js"]);
  });
});

describe("importSpecifiers", () => {
  it("reads every TS/JS import form once, in order", () => {
    const text = [
      `import { a } from "./a.js";`,
      `import "./side.js";`,
      `export * from './re.js';`,
      `export { b } from "../b.js";`,
      `const c = require("./c.cjs");`,
      `const d = await import("./d.js");`,
      `import { a2 } from "./a.js";`,
      `const dyn = import(name);`,
    ].join("\n");
    expect(importSpecifiers("typescript", text)).toEqual([
      "./a.js",
      "./side.js",
      "./re.js",
      "../b.js",
      "./c.cjs",
      "./d.js",
    ]);
  });

  it("reads Python imports including relative and bare-dot forms", () => {
    const text = [
      "import os.path, json as j  # comment",
      "from .x import y",
      "from .. import z, w as v",
      "from a.b import c",
      "from ..pkg import (",
      "    q,",
      ")",
    ].join("\n");
    expect(importSpecifiers("python", text)).toEqual([
      "os.path",
      "json",
      ".x",
      "..z",
      "..w",
      "a.b",
      "..pkg",
    ]);
  });

  it("reads Go single, aliased and grouped imports", () => {
    const text = [
      "package main",
      'import "fmt"',
      'import n "example.com/m/util"',
      "import (",
      '  "os"',
      '  h "example.com/m/internal/http"',
      '  _ "example.com/m/drv"',
      ")",
    ].join("\n");
    expect(importSpecifiers("go", text)).toEqual([
      "fmt",
      "example.com/m/util",
      "os",
      "example.com/m/internal/http",
      "example.com/m/drv",
    ]);
  });

  it("reads Rust mods and crate/super/self uses and skips external crates", () => {
    const text = [
      "mod parser;",
      "pub mod lexer;",
      "use crate::a::b::C;",
      "use super::x;",
      "use self::y::Z as W;",
      "use std::collections::HashMap;",
      "use serde::Serialize;",
      "use crate::m::{self, n, o as p};",
    ].join("\n");
    expect(importSpecifiers("rust", text)).toEqual([
      "mod:parser",
      "mod:lexer",
      "crate::a::b::C",
      "super::x",
      "self::y::Z",
      "crate::m",
      "crate::m::n",
      "crate::m::o",
    ]);
  });
});

describe("candidatePaths", () => {
  const ctx = { goModule: "example.com/m" };

  it("gives TS candidates with the .ts twin and refuses bare or escaping specifiers", () => {
    expect(candidatePaths("typescript", "src/a/x.ts", "../b/y.js", {})).toEqual(
      ["src/b/y.js", "src/b/y.ts"],
    );
    expect(candidatePaths("typescript", "src/x.ts", "./v.mjs", {})).toEqual([
      "src/v.mjs",
      "src/v.mts",
    ]);
    expect(candidatePaths("typescript", "src/x.ts", "./c", {})).toContain(
      "src/c/index.ts",
    );
    expect(candidatePaths("typescript", "src/x.ts", "react", {})).toEqual([]);
    expect(candidatePaths("typescript", "x.ts", "../out.js", {})).toEqual([]);
  });

  it("resolves Python dots against the file directory", () => {
    expect(candidatePaths("python", "pkg/sub/m.py", ".x", {})).toEqual([
      "pkg/sub/x.py",
      "pkg/sub/x/__init__.py",
    ]);
    expect(candidatePaths("python", "pkg/sub/m.py", "..y", {})).toEqual([
      "pkg/y.py",
      "pkg/y/__init__.py",
    ]);
    expect(candidatePaths("python", "pkg/m.py", "a.b", {})).toEqual([
      "a/b.py",
      "a/b/__init__.py",
    ]);
    expect(candidatePaths("python", "m.py", "...z", {})).toEqual([]);
  });

  it("maps Go module imports to directories and ignores others", () => {
    expect(candidatePaths("go", "main.go", "example.com/m/util", ctx)).toEqual([
      "dir:util",
    ]);
    expect(candidatePaths("go", "main.go", "example.com/m", ctx)).toEqual([
      "dir:.",
    ]);
    expect(candidatePaths("go", "main.go", "fmt", ctx)).toEqual([]);
    expect(candidatePaths("go", "main.go", "example.com/mx/u", ctx)).toEqual(
      [],
    );
    expect(candidatePaths("go", "main.go", "example.com/m/u", {})).toEqual([]);
  });

  it("resolves Rust mod: differently for lib.rs and foo.rs", () => {
    expect(candidatePaths("rust", "src/lib.rs", "mod:x", {})).toEqual([
      "src/x.rs",
      "src/x/mod.rs",
    ]);
    expect(candidatePaths("rust", "src/foo.rs", "mod:x", {})).toEqual([
      "src/foo/x.rs",
      "src/foo/x/mod.rs",
    ]);
    expect(candidatePaths("rust", "src/foo/mod.rs", "mod:x", {})).toEqual([
      "src/foo/x.rs",
      "src/foo/x/mod.rs",
    ]);
  });

  it("resolves Rust crate, super and self paths longest first", () => {
    expect(candidatePaths("rust", "src/lib.rs", "crate::a::b::C", {})).toEqual([
      "src/a/b/C.rs",
      "src/a/b/C/mod.rs",
      "src/a/b.rs",
      "src/a/b/mod.rs",
      "src/a.rs",
      "src/a/mod.rs",
    ]);
    expect(candidatePaths("rust", "src/foo.rs", "super::x", {})).toEqual([
      "src/x.rs",
      "src/x/mod.rs",
    ]);
    expect(candidatePaths("rust", "src/foo.rs", "self::y::Z", {})).toEqual([
      "src/foo/y/Z.rs",
      "src/foo/y/Z/mod.rs",
      "src/foo/y.rs",
      "src/foo/y/mod.rs",
    ]);
  });
});
