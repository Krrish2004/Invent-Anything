import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  readFile,
  readdir,
  stat,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  copyImportFiles,
  type ImportPlace,
} from "./InventionImportFilesCopy.js";

const HEADER = "int pfa_init(void);\n";

const put = async (dir: string, path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};

/** The provider `mm` with one header, and the import folder of the consumer `fs`, already made. */
const setup = async () => {
  const base = await createTestTempDirectory("rea-invention-import-copy-");
  const from = join(base, "mm");
  const dir = join(base, "fs", "imports", "mm");
  await put(from, "src/pfa.h", HEADER);
  await mkdir(dir, { recursive: true });
  const place: ImportPlace = { name: "mm", from, dir, label: "imports/mm" };
  return { base, from, dir, place };
};
const refusal = async (place: ImportPlace, files: readonly string[]) => {
  const copied = await copyImportFiles(place, files);
  return copied.ok ? "copied" : copied.error;
};

describe("copyImportFiles", () => {
  it("copies each file once and says what it kept and what it wrote", async () => {
    const { from, dir, place } = await setup();
    await put(from, "Makefile", "test:\n");
    const files = ["src/pfa.h", "./src//pfa.h", "Makefile"];
    const first = await copyImportFiles(place, files);
    if (!first.ok) throw new Error(first.error);
    expect([...first.value.kept]).toEqual(["src/pfa.h"]);
    expect(first.value.written).toEqual(["src/pfa.h"]);
    expect(await readFile(join(dir, "src", "pfa.h"), "utf8")).toBe(HEADER);
    // The root Makefile belongs to the marker, so it is not copied.
    expect(await readdir(dir)).toEqual(["src"]);
    const second = await copyImportFiles(place, files);
    if (!second.ok) throw new Error(second.error);
    expect([...second.value.kept]).toEqual(["src/pfa.h"]);
    expect(second.value.written).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "copies the permission bits of the source",
    async () => {
      const { from, dir, place } = await setup();
      await chmod(join(from, "src", "pfa.h"), 0o755);
      const copied = await copyImportFiles(place, ["src/pfa.h"]);
      if (!copied.ok) throw new Error(copied.error);
      const info = await stat(join(dir, "src", "pfa.h"));
      expect(info.mode & 0o777).toBe(0o755);
    },
  );

  it.each(["../secret.c", "src/../../secret.c", "/etc/hostname", "", "."])(
    "refuses the path %j, which does not stay inside the provider",
    async (path) => {
      const { dir, place } = await setup();
      expect(await refusal(place, [path])).toContain("is not a path inside");
      expect(await readdir(dir)).toEqual([]);
    },
  );

  it("refuses a file that is missing, a folder and a file over 4 MiB", async () => {
    const { from, dir, place } = await setup();
    expect(await refusal(place, ["src/gone.c"])).toContain("is not in");
    expect(await refusal(place, ["src"])).toContain("is not a regular file");
    // A sparse file: it has the size and takes no room on the disk.
    await put(from, "src/big.bin", "");
    await truncate(join(from, "src", "big.bin"), 4 * 1024 * 1024 + 1);
    expect(await refusal(place, ["src/big.bin"])).toContain(
      "is larger than 4 MiB",
    );
    expect(await readdir(dir)).toEqual([]);
  });

  it("refuses a folder where the copy would be", async () => {
    const { dir, place } = await setup();
    await mkdir(join(dir, "src", "pfa.h"), { recursive: true });
    expect(await refusal(place, ["src/pfa.h"])).toBe(
      "imports/mm/src/pfa.h is not a regular file.",
    );
  });
});

describe("copyImportFiles through links", () => {
  it.skipIf(process.platform === "win32")(
    "refuses a source that is a symbolic link",
    async () => {
      const { from, dir, place } = await setup();
      await symlink(join(from, "src", "pfa.h"), join(from, "src", "alias.h"));
      expect(await refusal(place, ["src/alias.h"])).toBe(
        'File "src/alias.h" of import "mm" is a symbolic link.',
      );
      expect(await readdir(dir)).toEqual([]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a source that a linked folder leads out of the provider",
    async () => {
      const { base, from, dir, place } = await setup();
      await put(base, "outside/secret.h", "secret\n");
      await symlink(join(base, "outside"), join(from, "out"));
      expect(await refusal(place, ["out/secret.h"])).toContain(
        "resolves outside",
      );
      expect(await readdir(dir)).toEqual([]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a target that is a symbolic link and leaves what it points to alone",
    async () => {
      const { base, dir, place } = await setup();
      await put(base, "elsewhere.h", "mine\n");
      await mkdir(join(dir, "src"));
      await symlink(join(base, "elsewhere.h"), join(dir, "src", "pfa.h"));
      expect(await refusal(place, ["src/pfa.h"])).toBe(
        "imports/mm/src/pfa.h is a symbolic link.",
      );
      expect(await readFile(join(base, "elsewhere.h"), "utf8")).toBe("mine\n");
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a target behind a linked folder and writes nothing there",
    async () => {
      const { base, dir, place } = await setup();
      await mkdir(join(base, "outside"));
      await symlink(join(base, "outside"), join(dir, "src"));
      expect(await refusal(place, ["src/pfa.h"])).toBe(
        "imports/mm/src/pfa.h passes through a link that leaves imports/mm.",
      );
      expect(existsSync(join(base, "outside", "pfa.h"))).toBe(false);
    },
  );
});
