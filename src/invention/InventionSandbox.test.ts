import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { createInventionSandbox } from "./InventionSandbox.js";
import {
  MAX_UNTRACKED_FILE_BYTES,
  removeStaleSandboxes,
  sandboxRootOf,
  STALE_SANDBOX_MS,
} from "./InventionSandboxPlan.js";

const write = async (dir: string, files: Record<string, string>) => {
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
};
const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );
/** Sandboxes of these tests go in a test folder, never the user's cache, and keep no disk reserve. */
const open = async (workspace: string) => {
  const root = await createTestTempDirectory("rea-sandboxes-");
  const result = await createInventionSandbox(workspace, "op", {
    root,
    reserveBytes: 0,
  });
  if (!result.ok) throw result.error;
  return result.value;
};
const gitIn =
  (dir: string) =>
  (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      {
        cwd: dir,
      },
    );

describe("createInventionSandbox", () => {
  it("copies tracked and untracked files but not ignored ones in a git repo", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, {
      "tracked.ts": "t",
      ".gitignore": "ignored.txt\nnode_modules\n",
      "ignored.txt": "i",
      "sub/deep.ts": "d",
    });
    const git = gitIn(dir);
    git("init", "-q");
    git("add", "tracked.ts");
    git("commit", "-q", "-m", "init");
    const sandbox = await open(dir);
    try {
      expect(sandbox.root).toContain("rea-ia-sandbox-");
      expect(await readFile(join(sandbox.root, "tracked.ts"), "utf8")).toBe(
        "t",
      );
      expect(await readFile(join(sandbox.root, "sub/deep.ts"), "utf8")).toBe(
        "d",
      );
      expect(await exists(join(sandbox.root, "ignored.txt"))).toBe(false);
    } finally {
      await sandbox.dispose();
    }
  });

  it("walks a non-git workspace and symlinks node_modules", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, {
      "a.ts": "a",
      "dist/out.js": "o",
      ".ia/x.json": "x",
      "node_modules/pkg/index.js": "p",
      "src/b.ts": "b",
    });
    const sandbox = await open(dir);
    try {
      expect(await readFile(join(sandbox.root, "src/b.ts"), "utf8")).toBe("b");
      expect(await exists(join(sandbox.root, "dist/out.js"))).toBe(false);
      expect(await exists(join(sandbox.root, ".ia/x.json"))).toBe(false);
      const link = await lstat(join(sandbox.root, "node_modules"));
      expect(link.isSymbolicLink()).toBe(true);
      expect(
        await readFile(join(sandbox.root, "node_modules/pkg/index.js"), "utf8"),
      ).toBe("p");
    } finally {
      await sandbox.dispose();
    }
  });

  it("leaves the workspace untouched when a sandbox file is edited", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, { "a.ts": "original" });
    const sandbox = await open(dir);
    try {
      await writeFile(join(sandbox.root, "a.ts"), "changed");
      expect(await readFile(join(dir, "a.ts"), "utf8")).toBe("original");
    } finally {
      await sandbox.dispose();
    }
  });

  it("removes the sandbox on dispose, and dispose is idempotent", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, { "a.ts": "a" });
    const sandbox = await open(dir);
    expect(await exists(sandbox.root)).toBe(true);
    await sandbox.dispose();
    expect(await exists(sandbox.root)).toBe(false);
    await sandbox.dispose();
  });

  it("refuses a missing workspace", async () => {
    const root = await createTestTempDirectory("rea-sandboxes-");
    const result = await createInventionSandbox("/nonexistent-rea-ia", "op", {
      root,
    });
    expect(result.ok).toBe(false);
  });
});

describe("sandbox size and place", () => {
  it("goes under the given root, by default REA_IA_SANDBOX_DIR or the user's cache, never /tmp", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, { "a.ts": "a" });
    const root = await createTestTempDirectory("rea-sandboxes-");
    const result = await createInventionSandbox(dir, "op", {
      root,
      reserveBytes: 0,
    });
    if (!result.ok) throw result.error;
    try {
      expect(result.value.root.startsWith(root)).toBe(true);
    } finally {
      await result.value.dispose();
    }
    expect(sandboxRootOf({ REA_IA_SANDBOX_DIR: "/data/sb" })).toBe("/data/sb");
    expect(sandboxRootOf({ REA_IA_SANDBOX_DIR: "" })).toBe(
      join(homedir(), ".cache", "ia", "sandboxes"),
    );
  });

  it("leaves out a large untracked file but copies a large tracked one", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const big = "x".repeat(MAX_UNTRACKED_FILE_BYTES + 1);
    await write(dir, {
      "model.bin": big,
      "data/huge.csv": big,
      "src/a.ts": "a",
    });
    const git = gitIn(dir);
    git("init", "-q");
    git("add", "model.bin");
    git("commit", "-q", "-m", "init");
    const sandbox = await open(dir);
    try {
      expect((await stat(join(sandbox.root, "model.bin"))).size).toBe(
        big.length,
      );
      expect(await exists(join(sandbox.root, "data/huge.csv"))).toBe(false);
      expect(await readFile(join(sandbox.root, "src/a.ts"), "utf8")).toBe("a");
    } finally {
      await sandbox.dispose();
    }
  });

  it("refuses a copy over the byte limit and names the largest folder", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, { "experiments/run.json": "y".repeat(4096), "a.ts": "a" });
    const root = await createTestTempDirectory("rea-sandboxes-");
    const result = await createInventionSandbox(dir, "op", {
      root,
      maxBytes: 1024,
    });
    expect(result.ok).toBe(false);
    const message = result.ok ? "" : (result.error.userMessage ?? "");
    expect(message).toContain("over the 1 KiB limit");
    expect(message).toContain("largest: experiments 4 KiB");
  });

  it("removes only the sandboxes older than the stale age", async () => {
    const root = await createTestTempDirectory("rea-sandboxes-");
    const old = join(root, "rea-ia-sandbox-old");
    const fresh = join(root, "rea-ia-sandbox-new");
    const other = join(root, "keep-me");
    for (const path of [old, fresh, other]) await mkdir(path);
    const now = Date.now();
    const past = new Date(now - STALE_SANDBOX_MS - 60_000);
    await utimes(old, past, past);
    await utimes(other, past, past);
    expect(await removeStaleSandboxes([root], now)).toEqual([old]);
    expect(await exists(old)).toBe(false);
    expect(await exists(fresh)).toBe(true);
    expect(await exists(other)).toBe(true);
  });
});

describe("sandbox free disk space", () => {
  const MIB = 1024 * 1024;
  /** A workspace whose sandbox copy is exactly 4096 bytes. */
  const workspaceOf4096Bytes = async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await write(dir, { "a.ts": "x".repeat(4096) });
    return dir;
  };

  it("copies when the disk holds the copy plus the reserve, and asks about the sandbox root", async () => {
    const dir = await workspaceOf4096Bytes();
    const root = await createTestTempDirectory("rea-sandboxes-");
    const asked: string[] = [];
    const result = await createInventionSandbox(dir, "op", {
      root,
      reserveBytes: MIB,
      freeBytes: async (folder) => {
        asked.push(folder);
        return MIB + 4096;
      },
    });
    if (!result.ok) throw result.error;
    try {
      expect(asked).toEqual([root]);
      expect((await stat(join(result.value.root, "a.ts"))).size).toBe(4096);
    } finally {
      await result.value.dispose();
    }
  });

  it("refuses a copy that would leave less than the reserve free, and makes no folder", async () => {
    const dir = await workspaceOf4096Bytes();
    const root = await createTestTempDirectory("rea-sandboxes-");
    const result = await createInventionSandbox(dir, "op", {
      root,
      reserveBytes: 1024 * MIB,
      freeBytes: async () => 300 * MIB,
    });
    expect(result.ok).toBe(false);
    const message = result.ok ? "" : (result.error.userMessage ?? "");
    expect(message).toContain(`Only 300 MiB of disk space is free at ${root}`);
    expect(message).toContain("a sandbox copy of 1 MiB needs 1025 MiB there");
    expect(message).toContain("a reserve of 1024 MiB");
    expect(message).toContain("REA_IA_SANDBOX_DIR");
    expect(message).toContain("run without isolate");
    expect(await readdir(root)).toEqual([]);
  });

  it("refuses one byte short of the copy plus the reserve", async () => {
    const dir = await workspaceOf4096Bytes();
    const root = await createTestTempDirectory("rea-sandboxes-");
    const result = await createInventionSandbox(dir, "op", {
      root,
      reserveBytes: MIB,
      freeBytes: async () => MIB + 4095,
    });
    expect(result.ok).toBe(false);
    const message = result.ok ? "" : (result.error.userMessage ?? "");
    expect(message).toContain("Only 1 MiB of disk space is free at");
    expect(message).toContain("needs 2 MiB there");
  });

  it("makes copies one at a time, so each check sees the copies made before it", async () => {
    const dir = await workspaceOf4096Bytes();
    const root = await createTestTempDirectory("rea-sandboxes-");
    const seen: number[] = [];
    const options = {
      root,
      reserveBytes: 0,
      freeBytes: async (folder: string) => {
        seen.push((await readdir(folder)).length);
        return MIB;
      },
    };
    const results = await Promise.all([
      createInventionSandbox(dir, "op", options),
      createInventionSandbox(dir, "op", options),
    ]);
    for (const result of results) {
      if (!result.ok) throw result.error;
      await result.value.dispose();
    }
    expect(seen).toEqual([0, 1]);
  });

  it("does not refuse when the free space cannot be read", async () => {
    const dir = await workspaceOf4096Bytes();
    const unreadable = [
      async () => undefined,
      async () => {
        throw new Error("statfs failed");
      },
    ];
    for (const freeBytes of unreadable) {
      const root = await createTestTempDirectory("rea-sandboxes-");
      const result = await createInventionSandbox(dir, "op", {
        root,
        reserveBytes: Number.MAX_SAFE_INTEGER,
        freeBytes,
      });
      if (!result.ok) throw result.error;
      try {
        expect(await exists(join(result.value.root, "a.ts"))).toBe(true);
      } finally {
        await result.value.dispose();
      }
    }
  });
});
