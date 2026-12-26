import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionHardenProbe } from "../application/invention/InventionHardenLeaf.js";
import { snapshotInventionFiles } from "./InventionFileSnapshot.js";

// The adapter must fit the port that the hardening step calls it through.
const snapshotFiles: NonNullable<InventionHardenProbe["snapshotFiles"]> =
  snapshotInventionFiles;

const put = async (dir: string, path: string, text: string) => {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), text);
};

const read = (dir: string, path: string) => readFile(join(dir, path), "utf8");

const snapshot = async (dir: string, paths: string[]) => {
  const taken = await snapshotFiles(dir, paths, "op");
  if (!taken.ok) throw taken.error;
  return taken.value;
};

const refusal = async (workspace: string, paths: string[]): Promise<string> => {
  const result = await snapshotInventionFiles(workspace, paths, "op");
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error._tag).toBe("AnalysisInputError");
  return result.error.userMessage ?? "";
};

/** A workspace with three files, snapshotted together with a path that does not exist yet. */
const three = async () => {
  const dir = await createTestTempDirectory("rea-invention-");
  await put(dir, "src/a.ts", "a\n");
  await put(dir, "src/b.ts", "b\n");
  await put(dir, "src/c.ts", "c\n");
  const paths = ["src/a.ts", "src/b.ts", "src/c.ts", "src/new.ts"];
  return { dir, taken: await snapshot(dir, paths) };
};

describe("snapshotInventionFiles", () => {
  it("refuses a path outside the workspace", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const inner = join(dir, "inner");
    await mkdir(inner);
    await put(dir, "outside.ts", "x");
    expect(await refusal(inner, ["../outside.ts"])).toBe(
      'File "../outside.ts" resolves outside the workspace.',
    );
    expect(await refusal(inner, [join(dir, "outside.ts")])).toContain(
      "outside the workspace",
    );
    // A missing file outside is refused too: it is never taken for absent.
    expect(await refusal(inner, ["../missing.ts"])).toContain("outside");
  });

  it("refuses a symlink that leaves the workspace", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const other = await createTestTempDirectory("rea-invention-");
    await put(other, "secret.ts", "x");
    await symlink(join(other, "secret.ts"), join(dir, "link.ts"));
    expect(await refusal(dir, ["link.ts"])).toContain("outside");
  });

  it("refuses a directory and a file over 4 MiB", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await mkdir(join(dir, "d"));
    await writeFile(join(dir, "big.ts"), Buffer.alloc(4 * 1024 * 1024 + 1, 97));
    await writeFile(join(dir, "edge.ts"), Buffer.alloc(4 * 1024 * 1024, 97));
    expect(await refusal(dir, ["d"])).toBe('Path "d" is not a regular file.');
    expect(await refusal(dir, ["big.ts"])).toBe(
      'File "big.ts" is larger than 4 MiB.',
    );
    const edge = await snapshotInventionFiles(dir, ["edge.ts"], "op");
    expect(edge.ok).toBe(true);
  });

  it("answers with a refusal, not a throw, when the workspace is missing", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    expect(await refusal(join(dir, "nowhere"), ["a.ts"])).toContain(
      "(error ENOENT)",
    );
    await put(dir, "file.ts", "x");
    expect(await refusal(dir, ["file.ts/child.ts"])).toBe(
      'Could not snapshot "file.ts/child.ts" (error ENOTDIR).',
    );
  });

  it("takes each path once and names it relative to the workspace", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await put(dir, "sub/a.ts", "a\n");
    const taken = await snapshot(dir, [
      "sub/a.ts",
      "./sub/a.ts",
      "sub/../sub/a.ts",
      "sub/a.ts",
    ]);
    await put(dir, "sub/a.ts", "changed\n");
    expect(await taken.changed()).toEqual({ ok: true, value: ["sub/a.ts"] });
    expect(await taken.restore(["./sub/a.ts"])).toEqual({
      ok: true,
      value: ["sub/a.ts"],
    });
  });
});

describe("snapshot restore", () => {
  it("rewrites a changed file and a deleted file and reports them", async () => {
    const { dir, taken } = await three();
    await put(dir, "src/a.ts", "changed\n");
    await rm(join(dir, "src/b.ts"));
    expect(await taken.restore()).toEqual({
      ok: true,
      value: ["src/a.ts", "src/b.ts"],
    });
    expect(await read(dir, "src/a.ts")).toBe("a\n");
    expect(await read(dir, "src/b.ts")).toBe("b\n");
    expect(await taken.restore()).toEqual({ ok: true, value: [] });
  });

  it("leaves an unchanged file and an absent one alone", async () => {
    const { dir, taken } = await three();
    const before = await stat(join(dir, "src/c.ts"));
    await put(dir, "src/new.ts", "made after the snapshot\n");
    expect(await taken.restore()).toEqual({ ok: true, value: [] });
    const after = await stat(join(dir, "src/c.ts"));
    // An atomic rewrite would have given the file a new inode.
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    expect(await read(dir, "src/new.ts")).toBe("made after the snapshot\n");
    await rm(join(dir, "src/new.ts"));
    expect(await taken.restore(["src/new.ts"])).toEqual({
      ok: true,
      value: [],
    });
    expect(existsSync(join(dir, "src/new.ts"))).toBe(false);
  });

  it("restores only the named files", async () => {
    const { dir, taken } = await three();
    await put(dir, "src/a.ts", "changed a\n");
    await put(dir, "src/b.ts", "changed b\n");
    expect(await taken.restore(["src/b.ts", "src/unknown.ts"])).toEqual({
      ok: true,
      value: ["src/b.ts"],
    });
    expect(await read(dir, "src/a.ts")).toBe("changed a\n");
    expect(await read(dir, "src/b.ts")).toBe("b\n");
    expect(await taken.restore([])).toEqual({ ok: true, value: [] });
    expect(await read(dir, "src/a.ts")).toBe("changed a\n");
  });

  it.skipIf(process.platform === "win32")(
    "puts back the exact bytes and the mode of a file whose folder was removed",
    async () => {
      const dir = await createTestTempDirectory("rea-invention-");
      const bytes = Buffer.from([0, 255, 13, 10, 128, 7]);
      await mkdir(join(dir, "deep/er"), { recursive: true });
      await writeFile(join(dir, "deep/er/run.sh"), bytes);
      await chmod(join(dir, "deep/er/run.sh"), 0o755);
      const taken = await snapshot(dir, ["deep/er/run.sh"]);
      await rm(join(dir, "deep"), { recursive: true });
      expect(await taken.restore()).toEqual({
        ok: true,
        value: ["deep/er/run.sh"],
      });
      const now = await readFile(join(dir, "deep/er/run.sh"));
      expect(now.equals(bytes)).toBe(true);
      const info = await stat(join(dir, "deep/er/run.sh"));
      expect(info.mode & 0o777).toBe(0o755);
    },
  );

  it("refuses to write through a link that now leads outside the workspace", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const other = await createTestTempDirectory("rea-invention-");
    await put(dir, "a.ts", "a\n");
    await put(dir, "b.ts", "b\n");
    await put(other, "theirs.ts", "theirs\n");
    const taken = await snapshot(dir, ["a.ts", "b.ts"]);
    await rm(join(dir, "a.ts"));
    await symlink(join(other, "theirs.ts"), join(dir, "a.ts"));
    await put(dir, "b.ts", "changed\n");
    const restored = await taken.restore();
    expect(restored.ok).toBe(false);
    expect(!restored.ok && restored.error.userMessage).toBe(
      'Could not restore "a.ts" (it now leads outside the workspace).',
    );
    expect(await read(other, "theirs.ts")).toBe("theirs\n");
    // The other file was still put back.
    expect(await read(dir, "b.ts")).toBe("b\n");
  });

  it("makes no folder behind a link that took a parent folder's place", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    const other = await createTestTempDirectory("rea-invention-");
    await put(dir, "deep/er/a.ts", "a\n");
    const taken = await snapshot(dir, ["deep/er/a.ts"]);
    await rm(join(dir, "deep"), { recursive: true });
    await symlink(other, join(dir, "deep"));
    const restored = await taken.restore();
    expect(!restored.ok && restored.error.userMessage).toBe(
      'Could not restore "deep/er/a.ts" (it now leads outside the workspace).',
    );
    // The check comes before any folder is made, so nothing appears outside the workspace.
    expect(existsSync(join(other, "er"))).toBe(false);
  });
});

describe("snapshot changed", () => {
  it("lists a changed file and a deleted file and writes nothing", async () => {
    const { dir, taken } = await three();
    expect(await taken.changed()).toEqual({ ok: true, value: [] });
    await put(dir, "src/b.ts", "changed\n");
    await rm(join(dir, "src/a.ts"));
    await put(dir, "src/new.ts", "made after the snapshot\n");
    expect(await taken.changed()).toEqual({
      ok: true,
      value: ["src/a.ts", "src/b.ts"],
    });
    expect(existsSync(join(dir, "src/a.ts"))).toBe(false);
    expect(await read(dir, "src/b.ts")).toBe("changed\n");
  });

  it("lists a file that holds other bytes of the same length", async () => {
    const { dir, taken } = await three();
    await put(dir, "src/c.ts", "C\n");
    expect(await taken.changed()).toEqual({ ok: true, value: ["src/c.ts"] });
    expect(await taken.restore()).toEqual({ ok: true, value: ["src/c.ts"] });
    expect(await read(dir, "src/c.ts")).toBe("c\n");
  });

  it("lists a file whose place a folder took, which restore cannot put back", async () => {
    const dir = await createTestTempDirectory("rea-invention-");
    await put(dir, "a.ts", "a\n");
    const taken = await snapshot(dir, ["a.ts"]);
    await rm(join(dir, "a.ts"));
    await mkdir(join(dir, "a.ts"));
    expect(await taken.changed()).toEqual({ ok: true, value: ["a.ts"] });
    const restored = await taken.restore();
    expect(!restored.ok && restored.error.userMessage).toContain(
      'Could not restore "a.ts" (error ',
    );
  });
});
