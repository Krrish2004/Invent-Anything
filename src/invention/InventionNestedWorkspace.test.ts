import { mkdir, readdir, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { resolveNestedWorkspace } from "./InventionNestedWorkspace.js";

/** A workspace one level inside a temporary folder, so a stray write beside it would stay in that folder. */
const workspace = async (): Promise<string> => {
  const base = await createTestTempDirectory("rea-nested-workspace-");
  const root = join(base, "ws");
  await mkdir(root);
  return root;
};
const folder = async (root: string, path: string, create = false) => {
  const result = await resolveNestedWorkspace(root, path, "test", create);
  if (!result.ok) throw result.error;
  return result.value;
};
const refusal = async (root: string, path: string, create = false) => {
  const result = await resolveNestedWorkspace(root, path, "test", create);
  return result.ok ? `accepted ${result.value}` : result.error.userMessage;
};

describe("resolveNestedWorkspace", () => {
  it("creates the folder, gives its real path and is idempotent", async () => {
    const root = await workspace();
    const made = await folder(root, "kernel/mm", true);
    expect(made).toBe(join(root, "kernel", "mm"));
    expect((await stat(join(root, "kernel", "mm"))).isDirectory()).toBe(true);
    expect(await folder(root, "kernel/mm", true)).toBe(made);
    expect(await folder(root, "kernel/mm")).toBe(made);
  });

  it("gives null for a missing folder and creates nothing", async () => {
    const root = await workspace();
    expect(await folder(root, "mm")).toBeNull();
    expect(await folder(root, "kernel/mm")).toBeNull();
    expect(await readdir(root)).toEqual([]);
  });

  it("returns the same string however the folder is spelled", async () => {
    const root = await workspace();
    const made = await folder(root, "mm", true);
    for (const path of ["mm", "mm/", "./mm", "drivers/../mm"]) {
      expect(await folder(root, path)).toBe(made);
      expect(await folder(root, path, true)).toBe(made);
    }
  });

  it.each([
    ["..", "outside the workspace"],
    ["../sibling", "outside the workspace"],
    ["mm/../../sibling", "outside the workspace"],
    [".", "the workspace itself"],
    ["", "the workspace itself"],
    ["mm/..", "the workspace itself"],
    [".ia", "within the workspace's .ia folder"],
    [".ia/mm", "within the workspace's .ia folder"],
    ["mm/.ia", "within the workspace's .ia folder"],
  ])("refuses the path %j as %s and creates nothing", async (path, why) => {
    const root = await workspace();
    expect(await refusal(root, path)).toContain(why);
    expect(await refusal(root, path, true)).toContain(why);
    expect(await readdir(root)).toEqual([]);
    expect(await readdir(join(root, ".."))).toEqual(["ws"]);
  });

  it("refuses an absolute path, even one inside the workspace", async () => {
    const root = await workspace();
    const inside = join(root, "mm");
    expect(await refusal(root, inside, true)).toContain("must be relative");
    expect(await refusal(root, inside)).toContain("must be relative");
    expect(await readdir(root)).toEqual([]);
  });

  it("refuses a file where the folder would be", async () => {
    const root = await workspace();
    await writeFile(join(root, "mm"), "not a folder");
    expect(await refusal(root, "mm")).toContain("is not a folder");
    expect(await refusal(root, "mm", true)).toContain("cannot be created");
  });

  it("refuses a workspace that does not exist", async () => {
    const root = await workspace();
    const gone = join(root, "gone");
    expect(await refusal(gone, "mm", true)).toContain(
      "Cannot resolve workspace",
    );
    expect(await readdir(root)).toEqual([]);
  });
});

describe("resolveNestedWorkspace through links", () => {
  it.skipIf(process.platform === "win32")(
    "refuses a link that leaves the workspace and creates nothing behind it",
    async () => {
      const root = await workspace();
      const outside = await createTestTempDirectory("rea-nested-outside-");
      await symlink(outside, join(root, "link"));
      expect(await refusal(root, "link")).toContain("outside the workspace");
      for (const path of ["link", "link/mm", "link/kernel/mm"])
        expect(await refusal(root, path, true)).toContain(
          "passes through a link that leaves the workspace",
        );
      expect(await readdir(outside)).toEqual([]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a link into .ia and creates nothing behind it",
    async () => {
      const root = await workspace();
      await mkdir(join(root, ".ia"));
      await symlink(join(root, ".ia"), join(root, "alias"));
      expect(await refusal(root, "alias")).toContain(".ia folder");
      for (const path of ["alias", "alias/mm", "alias/kernel/mm"])
        expect(await refusal(root, path, true)).toContain(
          "passes through a link into the workspace's .ia folder",
        );
      expect(await readdir(join(root, ".ia"))).toEqual([]);
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a link back to the workspace itself",
    async () => {
      const root = await workspace();
      await symlink(root, join(root, "self"));
      for (const create of [false, true])
        expect(await refusal(root, "self", create)).toContain(
          "the workspace itself",
        );
    },
  );

  it.skipIf(process.platform === "win32")(
    "gives one string for a folder reached through links",
    async () => {
      const root = await workspace();
      const made = await folder(root, "mm", true);
      await symlink(join(root, "mm"), join(root, "alias"));
      await symlink(root, join(root, "..", "ws-link"));
      expect(await folder(root, "alias")).toBe(made);
      expect(await folder(root, "alias", true)).toBe(made);
      expect(await folder(join(root, "..", "ws-link"), "mm")).toBe(made);
    },
  );
});
