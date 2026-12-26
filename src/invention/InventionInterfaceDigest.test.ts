import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { digestInventionInterface } from "./InventionInterfaceDigest.js";

const digest = async (files: Record<string, string>, order?: string[]) => {
  const dir = await createTestTempDirectory("rea-invention-");
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  const result = await digestInventionInterface(
    dir,
    order ?? Object.keys(files),
    "op",
  );
  if (!result.ok) throw result.error;
  return result.value;
};

describe("digestInventionInterface", () => {
  it("returns a sha256 hex digest", async () => {
    expect(await digest({ "a.ts": "export const x = 1;\n" })).toMatch(
      /^[a-f0-9]{64}$/u,
    );
  });

  it("ignores body changes but not signature changes", async () => {
    const base = await digest({
      "a.ts": "export function f(a: number): number {\n  return a;\n}\n",
    });
    const body = await digest({
      "a.ts": "export function f(a: number): number {\n  return a + 1;\n}\n",
    });
    const sig = await digest({
      "a.ts": "export function f(a: string): number {\n  return 1;\n}\n",
    });
    expect(body).toBe(base);
    expect(sig).not.toBe(base);
  });

  it("hashes the whole content for unknown languages", async () => {
    const one = await digest({ "n.txt": "one" });
    expect(await digest({ "n.txt": "one" })).toBe(one);
    expect(await digest({ "n.txt": "two" })).not.toBe(one);
  });

  it("does not depend on file order", async () => {
    const files = {
      "a.ts": "export const a = 1;\n",
      "b.ts": "export const b = 2;\n",
    };
    expect(await digest(files, ["a.ts", "b.ts"])).toBe(
      await digest(files, ["b.ts", "a.ts"]),
    );
  });

  it("refuses missing and escaping files", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const out = await createTestTempDirectory("rea-invention-out-");
    await writeFile(join(out, "o.ts"), "");
    await symlink(join(out, "o.ts"), join(dir, "link.ts"));
    for (const path of ["missing.ts", "../o.ts", "link.ts"]) {
      const result = await digestInventionInterface(dir, [path], "op");
      expect(result.ok).toBe(false);
    }
  });
});

describe("digestInventionInterface size limit", () => {
  const MAX = 4 * 1024 * 1024;
  const run = async (size: number) => {
    const dir = await createTestTempDirectory("rea-invention-");
    await writeFile(join(dir, "big.txt"), Buffer.alloc(size, 120));
    return digestInventionInterface(dir, ["big.txt"], "op");
  };

  it("accepts a file of exactly 4 MiB", async () => {
    expect((await run(MAX)).ok).toBe(true);
  });

  it("refuses a file one byte over 4 MiB as unreadable", async () => {
    const result = await run(MAX + 1);
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.userMessage).toContain("not a readable source file");
  });

  it("refuses a directory as not a source file", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await mkdir(join(dir, "sub"));
    const result = await digestInventionInterface(dir, ["sub"], "op");
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.error.userMessage).toContain("not a readable source file");
  });
});
