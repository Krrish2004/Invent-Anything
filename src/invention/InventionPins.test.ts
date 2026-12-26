import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionExistingSource } from "../domain/invention/inventionExistingSource.js";
import { pinExistingSource } from "./InventionPins.js";
import { runProgram } from "./InventionPinSupport.js";

const pkg = (
  ecosystem: "npm" | "pypi" | "crates" | "go" | "maven" | "apt" | "dnf",
  name: string,
  version: string,
): InventionExistingSource => ({ kind: "package", ecosystem, name, version });

const pin = async (dir: string, source: InventionExistingSource) => {
  const result = await pinExistingSource(dir, source, "test");
  if (!result.ok) throw result.error;
  return result.value;
};
const pinned = async (dir: string, source: InventionExistingSource) => {
  const found = await pin(dir, source);
  if (found === null || !("digest" in found))
    throw new Error(`not pinned: ${found?.detail}`);
  expect(found.digest).toMatch(/^[0-9a-f]{64}$/u);
  return found;
};
const unpinned = async (dir: string, source: InventionExistingSource) => {
  const found = await pin(dir, source);
  if (found === null || "digest" in found) throw new Error("expected no pin");
  return found.detail;
};
const workspace = () => createTestTempDirectory("rea-invention-pins-");

describe("npm", () => {
  const lock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": {},
      "node_modules/zod": { version: "4.0.5", integrity: "sha512-abc" },
      "node_modules/@s/p": { version: "1.0.0", resolved: "https://x/p.tgz" },
    },
  });
  it("pins a matching entry, scoped names too, and the digest tracks the integrity", async () => {
    const dir = await workspace();
    await writeFile(join(dir, "package-lock.json"), lock);
    const first = await pinned(dir, pkg("npm", "zod", "4.0.5"));
    await pinned(dir, pkg("npm", "@s/p", "1.0.0"));
    await writeFile(join(dir, "package-lock.json"), lock.replace("abc", "abd"));
    const second = await pinned(dir, pkg("npm", "zod", "4.0.5"));
    expect(second.digest).not.toBe(first.digest);
  });
  it("explains a version mismatch, an unlisted name, a missing or old lockfile", async () => {
    const dir = await workspace();
    expect(await unpinned(dir, pkg("npm", "zod", "4.1.0"))).toContain(
      "package-lock.json not found",
    );
    await writeFile(join(dir, "package-lock.json"), lock);
    expect(await unpinned(dir, pkg("npm", "zod", "4.1.0"))).toBe(
      "package-lock.json pins zod@4.0.5, not 4.1.0",
    );
    expect(await unpinned(dir, pkg("npm", "left-pad", "1.0.0"))).toContain(
      "does not list left-pad",
    );
    await writeFile(join(dir, "package-lock.json"), '{"lockfileVersion":1}');
    expect(await unpinned(dir, pkg("npm", "zod", "4.0.5"))).toContain(
      "lockfileVersion",
    );
    await writeFile(join(dir, "package-lock.json"), "{");
    expect(await unpinned(dir, pkg("npm", "zod", "4.0.5"))).toContain(
      "not valid JSON",
    );
  });
});

describe("pypi", () => {
  const poetry = `[[package]]\nname = "Foo_Bar"\nversion = "1.2.3"\nfiles = [\n  {file = "a.whl", hash = "sha256:aa"},\n]\n\n[[package]]\nname = "other"\nversion = "2.0"\n`;
  it("pins poetry.lock with name normalization, else requirements.txt", async () => {
    const dir = await workspace();
    await writeFile(join(dir, "poetry.lock"), poetry);
    await pinned(dir, pkg("pypi", "foo-bar", "1.2.3"));
    expect(await unpinned(dir, pkg("pypi", "foo-bar", "1.2.4"))).toContain(
      "poetry.lock pins foo-bar@1.2.3, not 1.2.4",
    );
    await writeFile(
      join(dir, "requirements.txt"),
      "# c\nrequests[socks]==2.31.0 ; python_version>'3'\nDjango==5.0\n",
    );
    await pinned(dir, pkg("pypi", "requests", "2.31.0"));
    await pinned(dir, pkg("pypi", "django", "5.0"));
    expect(await unpinned(dir, pkg("pypi", "django", "5.1"))).toContain(
      "requirements.txt pins django==5.0, not 5.1",
    );
    expect(await unpinned(dir, pkg("pypi", "nothing", "1"))).toContain(
      "do not list nothing",
    );
  });
  it("explains when neither file exists", async () => {
    expect(await unpinned(await workspace(), pkg("pypi", "x", "1"))).toContain(
      "neither",
    );
  });
});

describe("crates, go, maven", () => {
  it("pins Cargo.lock and mismatches", async () => {
    const dir = await workspace();
    await writeFile(
      join(dir, "Cargo.lock"),
      `[[package]]\nname = "serde"\nversion = "1.0.1"\nchecksum = "ff"\n`,
    );
    await pinned(dir, pkg("crates", "serde", "1.0.1"));
    expect(await unpinned(dir, pkg("crates", "serde", "2.0.0"))).toBe(
      "Cargo.lock pins serde@1.0.1, not 2.0.0",
    );
    expect(await unpinned(dir, pkg("crates", "rand", "1"))).toContain(
      "does not list rand",
    );
    expect(
      await unpinned(await workspace(), pkg("crates", "rand", "1")),
    ).toContain("Cargo.lock not found");
  });
  it("pins go.sum on the non-go.mod line", async () => {
    const dir = await workspace();
    await writeFile(
      join(dir, "go.sum"),
      "example.com/m v1.0.0 h1:abc=\nexample.com/m v1.0.0/go.mod h1:def=\nexample.com/n v2.0.0/go.mod h1:ghi=\n",
    );
    await pinned(dir, pkg("go", "example.com/m", "v1.0.0"));
    expect(await unpinned(dir, pkg("go", "example.com/m", "v1.1.0"))).toBe(
      "go.sum pins example.com/m v1.0.0, not v1.1.0",
    );
    expect(await unpinned(dir, pkg("go", "example.com/n", "v2.0.0"))).toContain(
      "does not list",
    );
    expect(await unpinned(await workspace(), pkg("go", "a", "v1"))).toContain(
      "go.sum not found",
    );
  });
  it("pins a pom.xml dependency", async () => {
    const dir = await workspace();
    await writeFile(
      join(dir, "pom.xml"),
      "<project><dependencies><dependency>\n<groupId>org.x</groupId>\n<artifactId>lib</artifactId>\n<version>3.1</version>\n</dependency></dependencies></project>",
    );
    await pinned(dir, pkg("maven", "org.x:lib", "3.1"));
    expect(await unpinned(dir, pkg("maven", "org.x:lib", "3.2"))).toBe(
      "pom.xml pins org.x:lib:3.1, not 3.2",
    );
    expect(await unpinned(dir, pkg("maven", "org.x:none", "1"))).toContain(
      "does not list",
    );
    expect(
      await unpinned(await workspace(), pkg("maven", "a:b", "1")),
    ).toContain("pom.xml not found");
  });
});

describe("git", () => {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.email=a@b.test",
        "-c",
        "user.name=IA",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd, env, encoding: "utf8" },
    ).trim();
  const repo = async (dir: string) => {
    git(dir, "init", "-q");
    await writeFile(join(dir, "f"), "x");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "c");
    return git(dir, "rev-parse", "HEAD");
  };
  it("pins HEAD of the workspace and of a nested checkout", async () => {
    const dir = await workspace();
    const rev = await repo(dir);
    await pinned(dir, { kind: "git", url: "u", rev });
    await mkdir(join(dir, "vendor/lib"), { recursive: true });
    const inner = await repo(join(dir, "vendor/lib"));
    await pinned(dir, {
      kind: "git",
      url: "u",
      rev: inner,
      path: "vendor/lib",
    });
  });
  it("explains a rev mismatch, a missing path, an escaping path and a non-checkout", async () => {
    const dir = await workspace();
    const rev = await repo(dir);
    const wrong = "0".repeat(40);
    expect(await unpinned(dir, { kind: "git", url: "u", rev: wrong })).toBe(
      `HEAD is ${rev}, not ${wrong}`,
    );
    expect(
      await unpinned(dir, { kind: "git", url: "u", rev, path: "nope" }),
    ).toContain("does not exist");
    expect(
      await unpinned(dir, { kind: "git", url: "u", rev, path: ".." }),
    ).toContain("outside the workspace");
    await mkdir(join(dir, "plain"));
    expect(
      await unpinned(dir, { kind: "git", url: "u", rev, path: "plain" }),
    ).toContain("not the root");
    expect(
      await unpinned(await workspace(), { kind: "git", url: "u", rev }),
    ).toContain("not a git checkout");
  });
});

describe("tool", () => {
  it("pins node --version and refuses a wrong version or a missing executable", async () => {
    const dir = await workspace();
    const version = process.version;
    const source = (v: string) => ({
      kind: "tool" as const,
      name: "node",
      version_command: ["node", "--version"],
      version: v,
    });
    await pinned(dir, source(version));
    expect(await unpinned(dir, source("v0.0.1"))).toContain("lacks v0.0.1");
    expect(
      await unpinned(dir, {
        kind: "tool",
        name: "x",
        version_command: ["ia-no-such-tool-xyz", "-v"],
        version: "1",
      }),
    ).toBe("ia-no-such-tool-xyz not found");
  });
});

describe("image", () => {
  it("gives a detail, never a throw, when the image cannot be inspected", async () => {
    const detail = await unpinned(await workspace(), {
      kind: "image",
      ref: "ia-no-such/image:none",
      digest: `sha256:${"a".repeat(64)}`,
    });
    expect(detail).toContain("not inspectable");
  });
  it("refuses a reference that reads as an option", async () => {
    expect(
      await unpinned(await workspace(), {
        kind: "image",
        ref: "--all",
        digest: `sha256:${"a".repeat(64)}`,
      }),
    ).toContain("not a usable image");
  });
});

const hasDpkg = (() => {
  try {
    execFileSync("dpkg-query", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("apt and dnf", () => {
  it.skipIf(!hasDpkg)(
    "pins the installed coreutils and refuses another version",
    async () => {
      const version = execFileSync(
        "dpkg-query",
        ["-W", "-f", "${Version}", "coreutils"],
        { encoding: "utf8" },
      );
      const dir = await workspace();
      await pinned(dir, pkg("apt", "coreutils", version));
      expect(await unpinned(dir, pkg("apt", "coreutils", "0.0"))).toContain(
        `not 0.0`,
      );
      expect(
        await unpinned(dir, pkg("apt", "ia-no-such-package", "1")),
      ).toContain("not installed");
    },
  );
  it("refuses an option-like name and never throws without rpm", async () => {
    const dir = await workspace();
    expect(await unpinned(dir, pkg("dnf", "--all", "1"))).toContain(
      "not a usable package name",
    );
    expect(
      typeof (await unpinned(dir, pkg("dnf", "ia-no-such-package", "1"))),
    ).toBe("string");
  });
});

describe("runProgram", () => {
  const node = process.execPath;

  it("reports a missing program as missing", async () => {
    expect(
      await runProgram("ia-no-such-program-xyz", [], { timeoutMs: 5000 }),
    ).toEqual({ kind: "missing" });
  });

  it("reports a non-zero exit as failed with its code, not missing", async () => {
    const result = await runProgram(
      node,
      ["-e", "process.stdout.write('out');process.exit(3)"],
      { timeoutMs: 10000 },
    );
    expect(result).toEqual({
      kind: "failed",
      output: "out",
      why: "exited with 3",
    });
  });

  it("reports a program that outlives its timeout as timed out", async () => {
    const result = await runProgram(node, ["-e", "setTimeout(()=>{},20000)"], {
      timeoutMs: 100,
    });
    expect(result).toMatchObject({
      kind: "failed",
      why: "timed out after 100 ms",
    });
  });

  it("returns the combined output of a program that succeeds", async () => {
    const result = await runProgram(
      node,
      ["-e", "console.log('a');console.error('b')"],
      { timeoutMs: 10000 },
    );
    expect(result).toEqual({ kind: "ran", output: "a\nb" });
  });
});
