import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { InventionImportPorts } from "../application/invention/InventionNestedImports.js";
import { materializeInventionImports } from "./InventionImportFiles.js";

// The adapter must fit the port that the nested round calls it through.
const materialize: NonNullable<InventionImportPorts["materializeImports"]> =
  materializeInventionImports;

type Sets = Parameters<typeof materialize>[1];

const put = async (dir: string, path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const read = (dir: string, path: string) => readFile(join(dir, path), "utf8");

const HEADER = "int pfa_init(void);\n";
const SOURCES = ["src/pfa.h", "src/pfa.c"];

/** A parent folder with the provider `mm` (two sources and a test) and the empty consumer `fs`. */
const workspaces = async () => {
  const base = await createTestTempDirectory("rea-invention-imports-");
  const mm = join(base, "mm");
  const fs = join(base, "fs");
  await put(mm, "src/pfa.c", "int pfa_init(void) { return 0; }\n");
  await put(mm, "src/pfa.h", HEADER);
  await put(mm, "tests/test_pfa.c", "int main(void) { return 0; }\n");
  await mkdir(fs);
  return { base, mm, fs };
};
const written = async (workspace: string, sets: Sets) => {
  const result = await materialize(workspace, sets, "test");
  if (!result.ok) throw result.error;
  return result.value;
};
const refusal = async (workspace: string, sets: Sets) => {
  const result = await materialize(workspace, sets, "test");
  return result.ok ? `wrote ${result.value.length}` : result.error.userMessage;
};

describe("materializeInventionImports", () => {
  it("copies the listed files and returns the paths it wrote, sorted", async () => {
    const { mm, fs } = await workspaces();
    const sets = [{ name: "mm", from: mm, files: SOURCES }];
    expect(await written(fs, sets)).toEqual([
      "imports/mm/src/pfa.c",
      "imports/mm/src/pfa.h",
    ]);
    expect(await read(fs, "imports/mm/src/pfa.h")).toBe(HEADER);
    expect(await read(fs, "imports/mm/src/pfa.c")).toContain("return 0");
    expect(await readdir(join(fs, "imports", "mm"))).toEqual(["src"]);
  });

  it("does not write a file again whose bytes are the same", async () => {
    const { mm, fs } = await workspaces();
    const sets = [{ name: "mm", from: mm, files: SOURCES }];
    await written(fs, sets);
    const header = join(fs, "imports", "mm", "src", "pfa.h");
    const source = join(fs, "imports", "mm", "src", "pfa.c");
    const past = new Date("2020-01-01T00:00:00Z");
    await utimes(header, past, past);
    await utimes(source, past, past);
    expect(await written(fs, sets)).toEqual([]);
    expect((await stat(header)).mtimeMs).toBe(past.getTime());
    // The same length with other bytes is a change.
    await put(mm, "src/pfa.h", HEADER.replace("init", "boot"));
    expect(await written(fs, sets)).toEqual(["imports/mm/src/pfa.h"]);
    expect(await read(fs, "imports/mm/src/pfa.h")).toContain("pfa_boot");
    expect((await stat(header)).mtimeMs).toBeGreaterThan(past.getTime());
    expect((await stat(source)).mtimeMs).toBe(past.getTime());
  });

  it("removes what a set no longer lists, a file somebody added too", async () => {
    const { mm, fs } = await workspaces();
    await written(fs, [{ name: "mm", from: mm, files: SOURCES }]);
    await put(fs, "imports/mm/src/extra.c", "int extra;\n");
    const fewer = [{ name: "mm", from: mm, files: ["src/pfa.h"] }];
    expect(await written(fs, fewer)).toEqual([
      "imports/mm/src/extra.c",
      "imports/mm/src/pfa.c",
    ]);
    expect(await readdir(join(fs, "imports", "mm", "src"))).toEqual(["pfa.h"]);
  });

  it.skipIf(process.platform === "win32")(
    "removes a stale link below the import folder, not what it points to",
    async () => {
      const { mm, fs } = await workspaces();
      await written(fs, [{ name: "mm", from: mm, files: SOURCES }]);
      await symlink(
        join(mm, "src", "pfa.h"),
        join(fs, "imports", "mm", "src", "alias.h"),
      );
      const fewer = [{ name: "mm", from: mm, files: ["src/pfa.h"] }];
      expect(await written(fs, fewer)).toEqual([
        "imports/mm/src/alias.h",
        "imports/mm/src/pfa.c",
      ]);
      expect(await readdir(join(fs, "imports", "mm", "src"))).toEqual([
        "pfa.h",
      ]);
      expect(await read(mm, "src/pfa.h")).toBe(HEADER);
    },
  );

  it("writes several imports in one call and leaves the others alone later", async () => {
    const { base, mm, fs } = await workspaces();
    const types = join(base, "types");
    await put(types, "src/types.h", "typedef int frame_t;\n");
    const both = [
      { name: "types", from: types, files: ["src/types.h"] },
      { name: "mm", from: mm, files: SOURCES },
    ];
    expect(await written(fs, both)).toEqual([
      "imports/mm/src/pfa.c",
      "imports/mm/src/pfa.h",
      "imports/types/src/types.h",
    ]);
    expect(await written(fs, [both[0]!])).toEqual([]);
    expect(existsSync(join(fs, "imports", "mm", "src", "pfa.h"))).toBe(true);
  });
});

describe("materializeInventionImports and the marker", () => {
  it("keeps a Makefile of one comment line for a provider with a Makefile and a src folder", async () => {
    const { mm, fs } = await workspaces();
    const sets = [{ name: "mm", from: mm, files: SOURCES }];
    const marker = join(fs, "imports", "mm", "Makefile");
    await put(mm, "Makefile", "test:\n\t@true\n");
    expect(await written(fs, sets)).toContain("imports/mm/Makefile");
    const text = await readFile(marker, "utf8");
    expect(text.startsWith("# ")).toBe(true);
    expect(text.trimEnd().split("\n")).toHaveLength(1);
    expect(await written(fs, sets)).toEqual([]);
    // The provider's own Makefile is never copied over the marker, even when a set lists it.
    const listed = [{ name: "mm", from: mm, files: [...SOURCES, "Makefile"] }];
    expect(await written(fs, listed)).toEqual([]);
    expect(await readFile(marker, "utf8")).toBe(text);
    // A marker somebody changed is written again.
    await writeFile(marker, "all:\n");
    expect(await written(fs, sets)).toEqual(["imports/mm/Makefile"]);
    expect(await readFile(marker, "utf8")).toBe(text);
  });

  it("removes the marker once the provider has no Makefile", async () => {
    const { mm, fs } = await workspaces();
    const sets = [{ name: "mm", from: mm, files: SOURCES }];
    const marker = join(fs, "imports", "mm", "Makefile");
    await put(mm, "Makefile", "test:\n\t@true\n");
    await written(fs, sets);
    await rm(join(mm, "Makefile"));
    expect(await written(fs, sets)).toEqual(["imports/mm/Makefile"]);
    expect(existsSync(marker)).toBe(false);
  });

  it("writes no marker for a provider without a src folder", async () => {
    const { base, fs } = await workspaces();
    const js = join(base, "js");
    await put(js, "Makefile", "test:\n\t@true\n");
    await put(js, "lib/a.mjs", "export const a = 1;\n");
    const sets = [{ name: "js", from: js, files: ["lib/a.mjs"] }];
    expect(await written(fs, sets)).toEqual(["imports/js/lib/a.mjs"]);
    expect(await readdir(join(fs, "imports", "js"))).toEqual(["lib"]);
  });
});

describe("materializeInventionImports refusals", () => {
  it.each(["virtio-gpu", "../x", "a/b", "", "."])(
    "refuses the name %j and writes nothing",
    async (name) => {
      const { mm, fs } = await workspaces();
      const sets = [{ name, from: mm, files: SOURCES }];
      expect(await refusal(fs, sets)).toContain(
        "must be 1 to 64 letters, digits and underscores",
      );
      expect(await readdir(fs)).toEqual([]);
    },
  );

  it("refuses a name that is listed twice and writes nothing", async () => {
    const { mm, fs } = await workspaces();
    const set = { name: "mm", from: mm, files: SOURCES };
    expect(await refusal(fs, [set, set])).toContain('"mm" is listed twice');
    expect(await readdir(fs)).toEqual([]);
  });

  it("refuses a provider folder that is relative or is not there", async () => {
    const { base, fs } = await workspaces();
    const relative = [{ name: "mm", from: "mm", files: SOURCES }];
    expect(await refusal(fs, relative)).toContain("must be an absolute path");
    const gone = [{ name: "mm", from: join(base, "gone"), files: SOURCES }];
    expect(await refusal(fs, gone)).toContain("cannot be opened");
    expect(await readdir(fs)).toEqual([]);
  });

  it("refuses a file that is not in the provider and a workspace that is not there", async () => {
    const { base, mm, fs } = await workspaces();
    const missing = [{ name: "mm", from: mm, files: ["src/gone.c"] }];
    expect(await refusal(fs, missing)).toContain(
      'File "src/gone.c" of import "mm" is not in',
    );
    const sets = [{ name: "mm", from: mm, files: SOURCES }];
    expect(await refusal(join(base, "none"), sets)).toContain(
      "Cannot write the imports of workspace",
    );
  });

  it.skipIf(process.platform === "win32")(
    "refuses imports or imports/<name> that is a symbolic link and writes nothing behind it",
    async () => {
      const { base, mm, fs } = await workspaces();
      const outside = join(base, "outside");
      const sets = [{ name: "mm", from: mm, files: SOURCES }];
      await mkdir(outside);
      await symlink(outside, join(fs, "imports"));
      expect(await refusal(fs, sets)).toContain("imports is a symbolic link");
      await rm(join(fs, "imports"));
      await mkdir(join(fs, "imports"));
      await symlink(outside, join(fs, "imports", "mm"));
      expect(await refusal(fs, sets)).toContain(
        "imports/mm is a symbolic link",
      );
      expect(await readdir(outside)).toEqual([]);
    },
  );
});
