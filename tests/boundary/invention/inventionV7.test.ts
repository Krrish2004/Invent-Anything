import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import {
  git,
  lockfile,
  must,
  put,
  readLedger,
  refusalRule,
  service,
  startExisting,
} from "../../fixtures/inventionV7Harness.js";

const npmLeftPad = (version: string) => ({
  kind: "package",
  ecosystem: "npm",
  name: "left-pad",
  version,
});

describe("an existing package leaf on a real lockfile", () => {
  it("completes pinned, goes stale on a version change, is refused, then recovers", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await put(
      workspace,
      "package-lock.json",
      lockfile({ "left-pad": "1.3.0" }),
    );
    await startExisting(workspace, npmLeftPad("1.3.0"));

    const built = must(
      await service.submitBuild({ workspace, node_id: "1", files: [] }),
    );
    expect(built.phase).toBe("complete");
    expect(built.build?.passed).toBe(true);
    const node = (await readLedger(workspace)).nodes["1"];
    expect(node.build.pin.digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(node.build.interface_digest).toBe(node.build.pin.digest);
    expect(must(await service.verify({ workspace })).verification?.ok).toBe(
      true,
    );

    await put(
      workspace,
      "package-lock.json",
      lockfile({ "left-pad": "1.2.0" }),
    );
    const inspected = must(
      await service.inspect({ workspace, view: "tree", verify_files: true }),
    );
    expect(inspected.modified_nodes).toContain("1");
    expect(
      (inspected.rows ?? []).find((row) => row.node_id === "1")?.status,
    ).not.toBe("complete");

    const refused = must(await service.reverify({ workspace }));
    expect(refused.rebuilt).toEqual([{ node_id: "1", passed: false }]);
    expect(refused.limitations?.join(" ")).toMatch(/not pinned/u);
    const direct = await service.submitBuild({
      workspace,
      node_id: "1",
      files: [],
    });
    expect(refusalRule(direct)).toBe("existing_missing");

    await put(
      workspace,
      "package-lock.json",
      lockfile({ "left-pad": "1.3.0" }),
    );
    const restored = must(await service.reverify({ workspace }));
    expect(restored.phase).toBe("complete");
  });
});

describe("an existing git project", () => {
  it("is pinned by its checkout's HEAD and goes stale on a new commit", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await put(workspace, "vendor/proj/README.md", "proj\n");
    git(workspace, "init", "-q", "vendor/proj");
    const proj = `${workspace}/vendor/proj`;
    git(proj, "add", ".");
    git(proj, "commit", "-q", "-m", "one");
    const rev = git(proj, "rev-parse", "HEAD");
    await startExisting(workspace, {
      kind: "git",
      url: "https://example.com/proj.git",
      rev,
      path: "vendor/proj",
    });
    const built = must(
      await service.submitBuild({ workspace, node_id: "1", files: [] }),
    );
    expect(built.phase).toBe("complete");

    await put(workspace, "vendor/proj/NEW.md", "more\n");
    git(proj, "add", ".");
    git(proj, "commit", "-q", "-m", "two");
    const inspected = must(
      await service.inspect({ workspace, view: "tree", verify_files: true }),
    );
    expect(inspected.modified_nodes).toContain("1");
  });
});

describe("an existing tool", () => {
  it("is pinned by its version command", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v7-");
    await startExisting(workspace, {
      kind: "tool",
      name: "node",
      version_command: ["node", "--version"],
      version: process.version,
    });
    const built = must(
      await service.submitBuild({ workspace, node_id: "1", files: [] }),
    );
    expect(built.phase).toBe("complete");
    expect((await readLedger(workspace)).nodes["1"].build.pin.detail).toContain(
      process.version,
    );
  });
});
