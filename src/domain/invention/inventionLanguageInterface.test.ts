import { describe, expect, it } from "vitest";
import { publicInterface } from "./inventionLanguageInterface.js";

const same = (
  language: "typescript" | "python" | "go" | "rust",
  a: string,
  b: string,
) => expect(publicInterface(language, a)).toEqual(publicInterface(language, b));
const differs = (
  language: "typescript" | "python" | "go" | "rust",
  a: string,
  b: string,
) =>
  expect(publicInterface(language, a)).not.toEqual(
    publicInterface(language, b),
  );

describe("publicInterface", () => {
  it("returns null for unknown languages", () => {
    expect(publicInterface(null, "# markdown")).toBeNull();
  });

  const ts = `// header
import { h } from "./h.js";
const helper = (n: number) => n + 1;
export function add(a: number, b: number): number {
  return helper(a) + b;
}
export const LIMIT: number = 5;
export interface Box {
  width: number;
}
export type Id = string | number;
export * from "./more.js";
export { h };
export default class Thing {
  run() { return 1; }
}
`;

  it("extracts TS exports with heads, types and sorted order", () => {
    const lines = publicInterface("typescript", ts) ?? [];
    expect(lines).toContain(
      "export function add(a: number, b: number): number",
    );
    expect(lines).toContain("export const LIMIT: number");
    expect(lines).toContain("export interface Box { width: number; }");
    expect(lines).toContain("export type Id = string | number;");
    expect(lines).toContain('export * from "./more.js";');
    expect(lines).toContain("export { h };");
    expect(lines).toContain("export default class Thing");
    expect(lines.some((line) => line.includes("helper"))).toBe(false);
    expect([...lines].sort()).toEqual(lines);
  });

  it("ignores TS bodies, private helpers and comments", () => {
    same(
      "typescript",
      ts,
      ts
        .replace("helper(a) + b", "helper(a) * 2 + b")
        .replace("helper", "bump")
        .replace("// header", "// changed export function nope(): void"),
    );
    same("typescript", ts, ts.replace("= 5;", "= 6;"));
  });

  it("changes TS interface when a signature, type or interface body changes", () => {
    differs("typescript", ts, ts.replace("b: number)", "b: string)"));
    differs("typescript", ts, ts.replace("width: number", "width: string"));
    differs("typescript", ts, ts.replace("string | number", "string"));
    differs("typescript", ts, `${ts}export const extra = 1;\n`);
  });

  it("handles multi-line TS signatures with object parameters", () => {
    const text = `export function f(\n  opts: { a: number },\n  b: string,\n): void {\n  return;\n}\n`;
    expect(publicInterface("typescript", text)).toEqual([
      "export function f( opts: { a: number }, b: string, ): void",
    ]);
  });

  const py = `import os
def _private(x):
    return x
def api(a, b=1):
    return _private(a)
class Model(Base):
    def method(self):
        return 1
__all__ = ["api", "Model"]
`;

  it("extracts Python public defs, classes and __all__", () => {
    expect(publicInterface("python", py)).toEqual([
      '__all__ = ["api", "Model"]',
      "class Model(Base):",
      "def api(a, b=1):",
    ]);
    same(
      "python",
      py,
      py
        .replace("return _private(a)", "return a + 1")
        .replace("_private", "_other"),
    );
    differs("python", py, py.replace("def api(a, b=1)", "def api(a, b=2)"));
  });

  const go = `package util
func helper() int { return 1 }
func Add(a, b int) int {
\treturn helper() + a + b
}
func (s *Store) Get(id string) (string, error) {
\treturn "", nil
}
type Box struct {
\tWidth int
}
const Max = 10
var secret = 1
`;

  it("extracts Go capitalized declarations and tracks signatures", () => {
    const lines = publicInterface("go", go) ?? [];
    expect(lines).toContain("func Add(a, b int) int");
    expect(lines).toContain("func (s *Store) Get(id string) (string, error)");
    expect(lines).toContain("type Box struct { Width int }");
    expect(lines).toContain("const Max");
    expect(
      lines.some((line) => line.includes("helper") || line.includes("secret")),
    ).toBe(false);
    same(
      "go",
      go,
      go
        .replace("return helper() + a + b", "return a + b")
        .replace("helper", "h2"),
    );
    differs("go", go, go.replace("Add(a, b int) int", "Add(a, b int64) int"));
    differs("go", go, go.replace("Width int", "Width int64"));
  });

  const rs = `use std::fmt;
fn private() {}
pub fn run(a: u32) -> u32 {
    private();
    a
}
pub struct Config {
    pub name: String,
}
pub const LIMIT: u32 = 5;
pub(crate) fn hidden() {}
pub use crate::inner::Thing;
pub trait Walk;
`;

  it("extracts Rust pub items up to { or ;", () => {
    const lines = publicInterface("rust", rs) ?? [];
    expect(lines).toContain("pub fn run(a: u32) -> u32");
    expect(lines).toContain("pub struct Config");
    expect(lines).toContain("pub const LIMIT: u32");
    expect(lines).toContain("pub use crate::inner::Thing");
    expect(lines).toContain("pub trait Walk");
    expect(lines.some((line) => line.includes("hidden"))).toBe(false);
    same(
      "rust",
      rs,
      rs.replace("    a\n", "    a + 1\n").replace("private", "quiet"),
    );
    differs("rust", rs, rs.replace("a: u32) -> u32", "a: u64) -> u32"));
  });
});

describe("publicInterface string literals", () => {
  it("does not read braces inside quoted strings as TS blocks", () => {
    for (const quote of ['"', "'", "`"]) {
      const text = `const s = ${quote}{${quote};\nexport const a = 1;\n`;
      expect(publicInterface("typescript", text)).toEqual(["export const a"]);
    }
  });

  it("does not end a TS export head at a symbol inside a quoted string", () => {
    expect(
      publicInterface("typescript", 'export const X: "a=b" = 1;\n'),
    ).toEqual(['export const X: "a=b"']);
    expect(
      publicInterface("typescript", "export const Y: 'c{d' = 1;\n"),
    ).toEqual(["export const Y: 'c{d'"]);
    expect(
      publicInterface("typescript", "export const Z: `e;f` = 1;\n"),
    ).toEqual(["export const Z: `e;f`"]);
  });

  it("skips a full-text export that contains quoted braces", () => {
    expect(
      publicInterface("typescript", 'export type T = "}" | "a";\n'),
    ).toEqual(['export type T = "}" | "a";']);
  });
});
