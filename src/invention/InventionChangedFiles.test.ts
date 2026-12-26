import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { changedSinceRef } from "./InventionChangedFiles.js";

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync(
    "git",
    ["-c", "user.email=ia@example.test", "-c", "user.name=IA", ...args],
    { cwd, env, encoding: "utf8" },
  ).trim();

const makeRepo = async (): Promise<string> => {
  const dir = await createTestTempDirectory("rea-invention-");
  git(dir, "init", "-q");
  for (const name of ["a.txt", "b.txt", "c.txt"])
    await writeFile(join(dir, name), "one\n");
  git(dir, "add", ".");
  git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "base");
  return dir;
};

const message = (result: Awaited<ReturnType<typeof changedSinceRef>>) => {
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return (result.error as AnalysisInputError).userMessage ?? "";
};

describe("changedSinceRef", () => {
  it("unions committed, unstaged, staged and untracked files, sorted", async () => {
    const dir = await makeRepo();
    await writeFile(join(dir, "b.txt"), "committed\n");
    git(dir, "add", ".");
    git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "next");
    await writeFile(join(dir, "c.txt"), "staged\n");
    git(dir, "add", "c.txt");
    await writeFile(join(dir, "a.txt"), "unstaged\n");
    await writeFile(join(dir, "z-new.txt"), "new\n");
    expect(await changedSinceRef(dir, "HEAD~1", "op")).toEqual({
      ok: true,
      value: ["a.txt", "b.txt", "c.txt", "z-new.txt"],
    });
  });

  it("returns nothing for a clean tree at HEAD", async () => {
    const dir = await makeRepo();
    expect(await changedSinceRef(dir, "HEAD", "op")).toEqual({
      ok: true,
      value: [],
    });
  });

  it("refuses a ref that starts with a dash or has odd characters", async () => {
    const dir = await makeRepo();
    expect(message(await changedSinceRef(dir, "--output=x", "op"))).toContain(
      "not a usable git ref",
    );
    expect(message(await changedSinceRef(dir, "a b;rm", "op"))).toContain(
      "not a usable git ref",
    );
  });

  it("reports git's message for an unknown ref", async () => {
    const dir = await makeRepo();
    expect(message(await changedSinceRef(dir, "no-such-ref", "op"))).toMatch(
      /^git failed: .*no-such-ref/su,
    );
  });

  it("reports git's message outside a repository", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(message(await changedSinceRef(dir, "HEAD", "op"))).toMatch(
      /^git failed: /u,
    );
  });

  it("accepts a 200-character ref past validation and refuses 201", async () => {
    const dir = await makeRepo();
    const ok200 = message(await changedSinceRef(dir, "a".repeat(200), "op"));
    expect(ok200).toMatch(/^git failed: /u);
    expect(ok200).not.toContain("not a usable git ref");
    expect(
      message(await changedSinceRef(dir, "a".repeat(201), "op")),
    ).toContain("not a usable git ref");
  });

  it("puts git's stderr in the message rather than the generic exec text", async () => {
    const dir = await makeRepo();
    const text = message(await changedSinceRef(dir, "no-such-ref", "op"));
    expect(text).toMatch(/^git failed: fatal: /u);
    expect(text).not.toContain("Command failed");
  });
});
