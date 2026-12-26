import { execFileSync } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { scanSourceTree } from "./InventionSourceScan.js";

const tree = async (files: Record<string, string>): Promise<string> => {
  const dir = await createTestTempDirectory("rea-invention-");
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  return dir;
};

describe("scanSourceTree", () => {
  it("filters, sorts and counts", async () => {
    const root = await tree({
      "b.ts": "x\n\ny\n",
      "a/z.py": "1",
      "a/notes.md": "skip",
      "a.go": "p\nq\nr",
      ".hidden/h.ts": "x",
      ".dot.ts": "x",
      "node_modules/m/i.js": "x",
      "dist/d.js": "x",
      "build/b.js": "x",
      "coverage/c.js": "x",
      "src/deep/q.sh": "   \n",
    });
    const result = await scanSourceTree(root, "op");
    expect(result).toEqual({
      ok: true,
      value: [
        { path: "a/z.py", loc: 1 },
        { path: "a.go", loc: 3 },
        { path: "b.ts", loc: 2 },
        { path: "src/deep/q.sh", loc: 0 },
      ],
    });
  });

  it("lists assembly files and leaves linker scripts and expect files out", async () => {
    const root = await tree({
      "arch/boot.S": "a\nb\n",
      "arch/isr.s": "a\n",
      "arch/linker.ld": "x\n",
      "tests/boot_serial.expect": "x\n",
    });
    expect(await scanSourceTree(root, "op")).toEqual({
      ok: true,
      value: [
        { path: "arch/boot.S", loc: 2 },
        { path: "arch/isr.s", loc: 1 },
      ],
    });
  });

  it("returns an empty list for an empty directory", async () => {
    const root = await tree({});
    expect(await scanSourceTree(root, "op")).toEqual({ ok: true, value: [] });
  });

  it("does not follow symlinks", async () => {
    const root = await tree({ "a.ts": "x" });
    const other = await tree({ "o.ts": "x" });
    await symlink(other, join(root, "link"));
    await symlink(join(other, "o.ts"), join(root, "l.ts"));
    const result = await scanSourceTree(root, "op");
    expect(result).toEqual({ ok: true, value: [{ path: "a.ts", loc: 1 }] });
  });

  it("refuses a root that is not a directory", async () => {
    const root = await tree({ "a.ts": "x" });
    for (const bad of [join(root, "a.ts"), join(root, "missing")]) {
      const result = await scanSourceTree(bad, "op");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error._tag).toBe("AnalysisInputError");
    }
  });

  it("accepts 4000 files and refuses 4001", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const write = async (from: number, to: number) => {
      for (let i = from; i < to; i += 1) {
        await writeFile(join(dir, `f${String(i).padStart(4, "0")}.ts`), "x");
      }
    };
    await write(0, 4000);
    const ok4000 = await scanSourceTree(dir, "op");
    expect(ok4000.ok && ok4000.value.length).toBe(4000);
    await write(4000, 4001);
    const over = await scanSourceTree(dir, "op");
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.error.userMessage).toContain("4000");
  });

  it("leaves out files git ignores inside a repository", async () => {
    const root = await tree({
      ".gitignore": "gen/\n",
      "keep.ts": "x",
      "gen/out.ts": "x",
    });
    execFileSync("git", ["init", "-q"], { cwd: root });
    const result = await scanSourceTree(root, "op");
    expect(result).toEqual({ ok: true, value: [{ path: "keep.ts", loc: 1 }] });
  });
});
