import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  listWorkspaceFiles,
  removeWorkspaceFiles,
} from "./InventionWorkspaceFiles.js";

const put = async (dir: string, path: string) => {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), "x\n");
};

describe("listWorkspaceFiles", () => {
  it("lists tracked and untracked files, skipping ignored files and .ia/", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    execFileSync("git", ["init", "-q"], { cwd: dir });
    await put(dir, ".gitignore");
    await writeFile(join(dir, ".gitignore"), "ignored.txt\n");
    await put(dir, "tracked.txt");
    execFileSync("git", ["add", "tracked.txt"], { cwd: dir });
    for (const p of ["new.py", "ignored.txt", ".ia/ledger.json", "sub/n.js"])
      await put(dir, p);
    expect(await listWorkspaceFiles(dir, "op")).toEqual({
      ok: true,
      value: [".gitignore", "new.py", "sub/n.js", "tracked.txt"],
    });
  });

  it("walks a directory that is not a git repository", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    for (const p of ["a.py", ".ia/x", "node_modules/m.js", "d/b.py"])
      await put(dir, p);
    expect(await listWorkspaceFiles(dir, "op")).toEqual({
      ok: true,
      value: ["a.py", "d/b.py"],
    });
  });
});

describe("removeWorkspaceFiles", () => {
  it("removes files and skips missing ones", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await put(dir, "a.py");
    await put(dir, "d/b.py");
    expect(
      await removeWorkspaceFiles(dir, ["a.py", "./d/b.py", "gone.py"], "op"),
    ).toEqual({ ok: true, value: ["a.py", "d/b.py"] });
    expect(existsSync(join(dir, "a.py"))).toBe(false);
  });

  it("refuses paths outside the workspace or under .ia/ and removes nothing", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await put(dir, "a.py");
    await put(dir, ".ia/ledger.json");
    for (const bad of [
      "../x",
      "/etc/passwd",
      ".ia/ledger.json",
      "d/../../x",
      "",
    ]) {
      const result = await removeWorkspaceFiles(dir, ["a.py", bad], "op");
      expect(result.ok).toBe(false);
    }
    expect(existsSync(join(dir, "a.py"))).toBe(true);
    expect(existsSync(join(dir, ".ia/ledger.json"))).toBe(true);
  });
});
