import { describe, expect, it } from "vitest";
import { exportDocs } from "./inventionSourceDocs.js";
import { publicInterface } from "./inventionLanguageInterface.js";

const header = `#ifndef ADD_H
#define ADD_H
#define MAX_ITEMS 16
#define SQUARE(x) ((x) * (x))
typedef struct { int x; int y; } Point;
typedef unsigned long u32;
typedef int (*binop)(int, int);
struct node { int v; struct node *next; };
int add(int a, int b);
const char *name_of(
  int id);
extern int counter;
static int hidden(void);
#endif
`;

const source = `#include "add.h"
// Adds two numbers.
int add(int a, int b) {
  return a + b; /* body */
}
static int helper(int v) { return v; }
/** Names things. */
const char *name_of(int id) {
  if (id > 0) { return "x{"; }
  return "y";
}
`;

describe("C publicInterface", () => {
  it("lists defines, typedefs, tagged types and declarations of a header", () => {
    expect(publicInterface("c", header)).toEqual(
      [
        "#define ADD_H",
        "#define MAX_ITEMS",
        "#define SQUARE",
        "typedef Point",
        "typedef u32",
        "typedef binop",
        "struct node",
        "int add(int a, int b)",
        "const char *name_of( int id)",
      ].sort(),
    );
  });

  it("lists non-static function definitions and skips static ones", () => {
    expect(publicInterface("c", source)).toEqual([
      "const char *name_of(int id)",
      "int add(int a, int b)",
    ]);
  });

  it("changes when a signature changes", () => {
    const a = publicInterface("c", source);
    const b = publicInterface("c", source.replace("int b)", "long b)"));
    expect(a).not.toEqual(b);
  });
});

describe("C publicInterface literals and unbalanced text", () => {
  it("skips an escaped backslash before the closing quote of a literal", () => {
    const text =
      'int f(void) { const char *s = "\\\\"; return 0; }\nint g(void) { return 1; }\n';
    expect(publicInterface("c", text)).toEqual(["int f(void)", "int g(void)"]);
  });

  it("names a typedef whose braces never close by its keyword, not a field", () => {
    expect(publicInterface("c", "typedef struct { int v;")).toEqual([
      "typedef struct",
    ]);
  });
});

describe("C doc comments", () => {
  it("pairs // and /** */ comments with definitions", () => {
    const docs = exportDocs("c", source);
    const doc = (sig: string) =>
      docs.find((d) => d.signature.startsWith(sig))?.doc;
    expect(doc("int add")).toBe("Adds two numbers.");
    expect(doc("const char *name_of")).toBe("Names things.");
  });
});
