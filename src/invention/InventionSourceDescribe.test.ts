import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { describeInventionSource } from "./InventionSourceDescribe.js";

const make = async (files: Record<string, string>) => {
  const dir = await createTestTempDirectory("rea-invention-");
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  return dir;
};

describe("describeInventionSource", () => {
  it("describes a file with its doc, exports and internal imports", async () => {
    const dir = await make({
      "src/a.ts": [
        "/** Adds things. */",
        'import { b } from "./b.js";',
        "/** Add two. */",
        "export const add = (x: number, y: number): number => x + y + b;",
        "",
      ].join("\n"),
      "src/b.ts": "export const b = 1;\n",
    });
    const result = await describeInventionSource(dir, ["src/a.ts"], "op");
    if (!result.ok) throw result.error;
    expect(result.value).toHaveLength(1);
    const [first] = result.value;
    expect(first?.path).toBe("src/a.ts");
    expect(first?.doc).toBe("Adds things.");
    expect(first?.exports[0]?.doc).toBe("Add two.");
    expect(first?.exports[0]?.signature).toContain("add");
    expect(first?.imports).toEqual(["src/b.ts"]);
  });

  it("expands a directory to sorted source files, skipping vendored dirs", async () => {
    const dir = await make({
      "lib/z.ts": "export const z = 1;\n",
      "lib/a.ts": "export const a = 1;\n",
      "lib/notes.txt": "hi",
      "lib/node_modules/x.ts": "export const x = 1;\n",
      "lib/dist/y.ts": "export const y = 1;\n",
      "lib/sub/m.py": "def m(): pass\n",
    });
    const result = await describeInventionSource(dir, ["lib"], "op");
    if (!result.ok) throw result.error;
    expect(result.value.map((d) => d.path)).toEqual([
      "lib/a.ts",
      "lib/sub/m.py",
      "lib/z.ts",
    ]);
  });

  it("caps directory expansion at 64 files", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 70; i += 1)
      files[`d/f${String(i).padStart(3, "0")}.ts`] = "export const v = 1;\n";
    const dir = await make(files);
    const result = await describeInventionSource(dir, ["d"], "op");
    if (!result.ok) throw result.error;
    expect(result.value).toHaveLength(64);
    expect(result.value[0]?.path).toBe("d/f000.ts");
  });

  it("refuses paths outside the workspace", async () => {
    const dir = await make({ "a.ts": "export const a = 1;\n" });
    const outside = await make({ "o.ts": "export const o = 1;\n" });
    await symlink(join(outside, "o.ts"), join(dir, "link.ts"));
    expect((await describeInventionSource(dir, ["link.ts"], "op")).ok).toBe(
      false,
    );
    expect((await describeInventionSource(dir, ["../x.ts"], "op")).ok).toBe(
      false,
    );
  });

  it("refuses files over 4 MiB and missing files", async () => {
    const dir = await make({ "big.ts": "x".repeat(4 * 1024 * 1024 + 1) });
    expect((await describeInventionSource(dir, ["big.ts"], "op")).ok).toBe(
      false,
    );
    expect((await describeInventionSource(dir, ["none.ts"], "op")).ok).toBe(
      false,
    );
  });
});
