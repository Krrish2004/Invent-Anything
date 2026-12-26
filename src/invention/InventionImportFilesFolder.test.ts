import { createHash } from "node:crypto";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { importDigest } from "../domain/invention/inventionImports.js";
import {
  entryAt,
  importFolderEntries,
  importFolderProblem,
  importPin,
  isImportName,
} from "./InventionImportFilesFolder.js";

const MM = { kind: "import", name: "mm" } as const;
const FS = { kind: "import", name: "fs" } as const;
const HEADER = "int pfa_init(void);\n";
const SOURCE = "int pfa_init(void) { return 0; }\n";
const ABSENT =
  "imports/mm is not there; the parent invention writes it when it builds this one";

const put = async (dir: string, path: string, text: string) => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** A workspace that holds the import `mm`: a header and a source. */
const imported = async (): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-import-pin-");
  await put(workspace, "imports/mm/src/pfa.h", HEADER);
  await put(workspace, "imports/mm/src/pfa.c", SOURCE);
  return workspace;
};
const digestOf = async (workspace: string): Promise<string | undefined> => {
  const pin = await importPin(workspace, MM);
  return "digest" in pin ? pin.digest : undefined;
};

describe("importPin", () => {
  it("is the digest of the files of the folder and stays the same", async () => {
    const workspace = await imported();
    const expected = importDigest([
      { path: "src/pfa.c", sha256: sha256(SOURCE) },
      { path: "src/pfa.h", sha256: sha256(HEADER) },
    ]);
    expect(await importPin(workspace, MM)).toEqual({
      digest: expected,
      detail: "import mm: 2 files",
    });
    expect(await digestOf(workspace)).toBe(expected);
  });

  it("changes when a copy changes, comes or goes", async () => {
    const workspace = await imported();
    const before = await digestOf(workspace);
    await put(workspace, "imports/mm/src/pfa.h", `${HEADER}/* edited */\n`);
    const edited = await digestOf(workspace);
    expect(edited).not.toBe(before);
    await put(workspace, "imports/mm/src/pfa.h", HEADER);
    expect(await digestOf(workspace)).toBe(before);
    await put(workspace, "imports/mm/arch/irq.S", "irq:\n");
    expect(await digestOf(workspace)).not.toBe(before);
    await rm(join(workspace, "imports", "mm", "arch", "irq.S"));
    await rm(join(workspace, "imports", "mm", "src", "pfa.c"));
    expect(await digestOf(workspace)).not.toBe(before);
  });

  it("leaves the marker out, and counts a Makefile further down", async () => {
    const workspace = await imported();
    const before = await digestOf(workspace);
    await put(workspace, "imports/mm/Makefile", "# marker\n");
    expect(await digestOf(workspace)).toBe(before);
    await put(workspace, "imports/mm/src/Makefile", "all:\n");
    expect(await digestOf(workspace)).not.toBe(before);
  });

  it("reports a folder that is missing, empty or holds only the marker", async () => {
    const workspace = await createTestTempDirectory("rea-import-pin-");
    expect(await importPin(workspace, MM)).toEqual({ detail: ABSENT });
    await mkdir(join(workspace, "imports", "mm", "src"), { recursive: true });
    expect(await importPin(workspace, MM)).toEqual({ detail: ABSENT });
    await put(workspace, "imports/mm/Makefile", "# marker\n");
    expect(await importPin(workspace, MM)).toEqual({ detail: ABSENT });
    const gone = join(workspace, "no-such-workspace");
    expect(await importPin(gone, MM)).toEqual({ detail: ABSENT });
  });

  it("gives no pin for a name that no import can have", async () => {
    const workspace = await imported();
    const source = { kind: "import", name: "../mm" } as const;
    expect(await importPin(workspace, source)).toEqual({
      detail: '"../mm" is not a name an import can have',
    });
  });

  it.skipIf(process.platform === "win32")(
    "does not count a link, and gives no pin for a linked folder",
    async () => {
      const workspace = await imported();
      const before = await digestOf(workspace);
      const mm = join(workspace, "imports", "mm");
      await symlink(join(mm, "src", "pfa.h"), join(mm, "src", "alias.h"));
      expect(await digestOf(workspace)).toBe(before);
      await symlink(mm, join(workspace, "imports", "fs"));
      expect(await importPin(workspace, FS)).toEqual({
        detail:
          "imports/fs is a symbolic link; an import is a plain folder of the workspace.",
      });
    },
  );
});

describe("the import folder", () => {
  it("knows the names an import may have", () => {
    expect(isImportName("virtio_gpu2")).toBe(true);
    for (const name of ["", "virtio-gpu", "a/b", "..", "a".repeat(65)])
      expect(isImportName(name)).toBe(false);
  });

  it("looks at a path without following a link", async () => {
    const workspace = await imported();
    const header = join(workspace, "imports", "mm", "src", "pfa.h");
    expect(await entryAt(join(workspace, "none"))).toBeNull();
    expect((await entryAt(header))?.isFile()).toBe(true);
    if (process.platform === "win32") return;
    await symlink(header, join(workspace, "alias.h"));
    const alias = await entryAt(join(workspace, "alias.h"));
    expect(alias?.isSymbolicLink()).toBe(true);
  });

  it("lists what is below a folder with paths from it", async () => {
    const workspace = await imported();
    await put(workspace, "imports/mm/Makefile", "# marker\n");
    await mkdir(join(workspace, "imports", "mm", "empty"));
    const entries = await importFolderEntries(join(workspace, "imports", "mm"));
    const paths = entries.map((entry) => entry.path).sort();
    expect(paths).toEqual(["Makefile", "src/pfa.c", "src/pfa.h"]);
    expect(entries.every((entry) => entry.regular)).toBe(true);
  });

  it("takes a plain or a missing folder and refuses a file in its place", async () => {
    const workspace = await imported();
    expect(await importFolderProblem(workspace, "mm")).toBeUndefined();
    expect(await importFolderProblem(workspace, "fs")).toBeUndefined();
    await put(workspace, "imports/fs", "not a folder\n");
    expect(await importFolderProblem(workspace, "fs")).toBe(
      "imports/fs is not a folder.",
    );
    const empty = await createTestTempDirectory("rea-import-pin-");
    expect(await importFolderProblem(empty, "mm")).toBeUndefined();
    await put(empty, "imports", "a file\n");
    expect(await importFolderProblem(empty, "mm")).toBe(
      "imports is not a folder.",
    );
  });
});
