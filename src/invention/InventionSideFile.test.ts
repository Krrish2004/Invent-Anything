import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { ok } from "../domain/result.js";
import { readInventionSideFile } from "./InventionSideFile.js";

const path = "tests/boot_uart.repeat";
const operation = "submit_invention_build";

describe("readInventionSideFile", () => {
  it("distinguishes a missing file, a regular file and a directory", async () => {
    const workspace = await createTestTempDirectory("rea-side-file-");
    const read = () => readInventionSideFile(workspace, path, operation);
    expect(await read()).toEqual(ok(undefined));
    await mkdir(join(workspace, "tests"));
    await writeFile(join(workspace, path), "3\n");
    expect(await read()).toEqual(ok("3\n"));
    const directory = await readInventionSideFile(
      workspace,
      "tests",
      operation,
    );
    expect(!directory.ok && directory.error.userMessage).toContain(
      "regular file",
    );
  });

  it("refuses an absolute path and a traversal outside the workspace", async () => {
    const workspace = await createTestTempDirectory("rea-side-file-");
    for (const outside of [join(workspace, path), `../${path}`]) {
      const result = await readInventionSideFile(workspace, outside, operation);
      expect(!result.ok && result.error.userMessage).toContain(
        "inside the workspace",
      );
    }
  });

  it.skipIf(process.platform === "win32")(
    "refuses a link to an outside file",
    async () => {
      const workspace = await createTestTempDirectory("rea-side-file-");
      const outside = await createTestTempDirectory("rea-side-file-outside-");
      const target = join(outside, "value.repeat");
      await writeFile(target, "3\n");
      await mkdir(join(workspace, "tests"));
      await symlink(target, join(workspace, path));
      const result = await readInventionSideFile(workspace, path, operation);
      expect(!result.ok && result.error.userMessage).toContain(
        "inside the workspace",
      );
    },
  );
});
