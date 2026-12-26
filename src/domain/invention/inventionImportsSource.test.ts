import { describe, expect, it } from "vitest";
import {
  IMPORTS_DIR,
  inventionImportSourceSchema,
  isImportPath,
} from "./inventionImportsSource.js";

const parses = (value: unknown): boolean =>
  inventionImportSourceSchema.safeParse(value).success;

describe("inventionImportSourceSchema", () => {
  it("takes a name of letters, digits and underscores", () => {
    expect(parses({ kind: "import", name: "mm" })).toBe(true);
    expect(parses({ kind: "import", name: "virtio_gpu2" })).toBe(true);
    expect(parses({ kind: "import", name: "A" })).toBe(true);
    expect(parses({ kind: "import", name: "a".repeat(64) })).toBe(true);
  });

  it.each([
    ["an empty name", { kind: "import", name: "" }],
    ["a name of 65 characters", { kind: "import", name: "a".repeat(65) }],
    ["a hyphen", { kind: "import", name: "virtio-gpu" }],
    ["a path", { kind: "import", name: "sub/mm" }],
    ["a dot", { kind: "import", name: ".." }],
    ["a space", { kind: "import", name: "m m" }],
    ["a line break", { kind: "import", name: "mm\n" }],
    ["no name", { kind: "import" }],
    ["another kind", { kind: "invention", name: "mm" }],
    ["an unknown key", { kind: "import", name: "mm", path: "mm" }],
  ])("refuses %s", (_what, value) => {
    expect(parses(value)).toBe(false);
  });

  it("keeps the parsed value as it was given", () => {
    const source = { kind: "import", name: "mm" };
    expect(inventionImportSourceSchema.parse(source)).toEqual(source);
  });
});

describe("isImportPath", () => {
  it("names the folder of the imports", () => {
    expect(IMPORTS_DIR).toBe("imports");
  });

  it.each([
    "imports/mm/src/pfa.h",
    "imports/mm/Makefile",
    "./imports/mm/src/pfa.c",
    "imports//mm/a.h",
    "src/../imports/mm/a.h",
    "imports/virtio_gpu2/arch/irq.S",
    "imports/mm/src/",
  ])("is true for %s", (path) => {
    expect(isImportPath(path)).toBe(true);
  });

  it.each([
    "imports",
    "imports/",
    "imports/mm",
    "imports/mm/",
    "imports/readme.md",
    "imports/virtio-gpu/src/a.h",
    "imports/mm/../../src/a.c",
    "/imports/mm/a.h",
    "src/imports/mm/a.h",
    "Imports/mm/a.h",
    "importsx/mm/a.h",
    "src/pfa.c",
    "",
  ])("is false for %j", (path) => {
    expect(isImportPath(path)).toBe(false);
  });
});
