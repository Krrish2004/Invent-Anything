import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { gitBaseCommit, measureEditedFiles } from "./InventionGitDiff.js";

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

const makeRepo = async (): Promise<{ dir: string; base: string }> => {
  const dir = await createTestTempDirectory("rea-ia-gitdiff-");
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "ia@example.test");
  git(dir, "config", "user.name", "IA Test");
  await writeFile(join(dir, "a.txt"), "one\ntwo\nthree\n");
  await writeFile(join(dir, "b.txt"), "alpha\n");
  git(dir, "add", ".");
  git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "base");
  return { dir, base: git(dir, "rev-parse", "HEAD") };
};

describe("gitBaseCommit", () => {
  it("returns HEAD inside a work tree", async () => {
    const { dir, base } = await makeRepo();
    expect(await gitBaseCommit(dir, "op")).toEqual({ ok: true, value: base });
  });

  it("returns null outside a git work tree", async () => {
    const dir = await createTestTempDirectory("rea-ia-gitdiff-none-");
    expect(await gitBaseCommit(dir, "op")).toEqual({ ok: true, value: null });
  });

  it("returns null for a repository without commits", async () => {
    const dir = await createTestTempDirectory("rea-ia-gitdiff-empty-");
    git(dir, "init", "-q");
    expect(await gitBaseCommit(dir, "op")).toEqual({ ok: true, value: null });
  });
});

describe("measureEditedFiles", () => {
  it("counts added non-blank lines and ignores blanks and removals", async () => {
    const { dir, base } = await makeRepo();
    await writeFile(join(dir, "a.txt"), "one\nnew1\n\n   \nnew2\nthree\n");
    const result = await measureEditedFiles(dir, ["a.txt"], base, "op");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]).toMatchObject({
      path: "a.txt",
      loc: 2,
      measure: "diff",
    });
    expect(result.value[0]?.sha256).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("counts an added line that begins with two plus signs", async () => {
    const { dir, base } = await makeRepo();
    await writeFile(join(dir, "b.txt"), "alpha\n++x\n");
    const result = await measureEditedFiles(dir, ["b.txt"], base, "op");
    expect(result.ok && result.value[0]?.loc).toBe(1);
  });

  it("reports zero for an unchanged file", async () => {
    const { dir, base } = await makeRepo();
    const result = await measureEditedFiles(dir, ["a.txt"], base, "op");
    expect(result.ok && result.value[0]?.loc).toBe(0);
  });

  it("measures several files and works from a subdirectory workspace", async () => {
    const { dir, base } = await makeRepo();
    await mkdir(join(dir, "sub"));
    await writeFile(join(dir, "sub", "c.txt"), "c\n");
    git(dir, "add", ".");
    git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "sub");
    const next = git(dir, "rev-parse", "HEAD");
    await writeFile(join(dir, "sub", "c.txt"), "c\nd\ne\n");
    const result = await measureEditedFiles(
      join(dir, "sub"),
      ["c.txt"],
      next,
      "op",
    );
    expect(result.ok && result.value[0]?.loc).toBe(2);
    const both = await measureEditedFiles(dir, ["a.txt", "b.txt"], base, "op");
    expect(both.ok && both.value.map((file) => file.path)).toEqual([
      "a.txt",
      "b.txt",
    ]);
  });

  it("refuses an untracked file with the submit-in-files message", async () => {
    const { dir, base } = await makeRepo();
    await writeFile(join(dir, "new.txt"), "fresh\n");
    const result = await measureEditedFiles(dir, ["new.txt"], base, "op");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.userMessage).toBe(
      `new.txt did not exist at ${base}; submit new files in files.`,
    );
  });

  it("refuses a missing file and a path outside the workspace", async () => {
    const { dir, base } = await makeRepo();
    expect((await measureEditedFiles(dir, ["gone.txt"], base, "op")).ok).toBe(
      false,
    );
    expect((await measureEditedFiles(dir, ["../x.txt"], base, "op")).ok).toBe(
      false,
    );
  });

  it("refuses a base that is not a commit id", async () => {
    const { dir } = await makeRepo();
    for (const base of ["--output=/tmp/x", "deadbeef00", ""]) {
      expect((await measureEditedFiles(dir, ["a.txt"], base, "op")).ok).toBe(
        false,
      );
    }
  });

  it("fails cleanly in a non-repository directory", async () => {
    const dir = await createTestTempDirectory("rea-ia-gitdiff-norepo-");
    await writeFile(join(dir, "a.txt"), "x\n");
    const result = await measureEditedFiles(dir, ["a.txt"], "abcdef12", "op");
    expect(result.ok).toBe(false);
  });
});
