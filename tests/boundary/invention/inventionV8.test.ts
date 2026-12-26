import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  know,
  leaf,
  must,
  put,
  readLedger,
  refusalRule,
  service,
  startExisting,
} from "../../fixtures/inventionV7Harness.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const reaCli = join(repoRoot, "scripts", "ia.mjs");

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Poll until the pid is gone, for up to five seconds. */
const goneWithin = async (pid: number): Promise<boolean> => {
  for (let i = 0; i < 50; i += 1) {
    if (!isAlive(pid)) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return !isAlive(pid);
};

const serverSource = (announce: boolean) =>
  [
    'import { writeFileSync } from "node:fs";',
    'writeFileSync("server.pid", String(process.pid));',
    announce
      ? 'setTimeout(() => console.log("ready on 0"), 300);'
      : 'setTimeout(() => console.log("starting"), 300);',
    "setInterval(() => {}, 1000);",
    "",
  ].join("\n");

const expectCommand = () => [
  process.execPath,
  reaCli,
  "invention-expect",
  "--pattern",
  "ready on",
  "--timeout-ms",
  "15000",
  "--",
  process.execPath,
  "src/server.mjs",
];

/** A single-leaf invention whose buildable decision carries the node's own test command. */
const startServerLeaf = async (workspace: string, command: string[]) => {
  must(await service.start({ workspace, name: "Server", goal: "a server" }));
  await know(workspace, "1");
  must(
    await service.decide({
      workspace,
      node_id: "1",
      decision: {
        ...leaf([], { files: ["src/server.mjs"] }),
        test_command: command,
      },
    }),
  );
};

const pidOf = async (workspace: string) =>
  Number(await readFile(join(workspace, "server.pid"), "utf8"));

describe("a node test command with an output expectation", () => {
  it("passes while the server prints its marker and fails, leaving no process, once it does not", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v8-");
    await put(workspace, "src/server.mjs", serverSource(true));
    const command = expectCommand();
    await startServerLeaf(workspace, command);

    const built = must(
      await service.submitBuild({
        workspace,
        node_id: "1",
        files: ["src/server.mjs"],
      }),
    );
    expect(built.phase).toBe("complete");
    expect(built.build?.passed).toBe(true);
    expect((await readLedger(workspace)).nodes["1"].build.test_command).toEqual(
      command,
    );
    expect(await goneWithin(await pidOf(workspace))).toBe(true);

    await put(workspace, "src/server.mjs", serverSource(false));
    const stale = must(
      await service.inspect({ workspace, view: "tree", verify_files: true }),
    );
    expect(stale.modified_nodes).toContain("1");
    const failed = must(await service.reverify({ workspace }));
    expect(failed.rebuilt).toEqual([{ node_id: "1", passed: false }]);
    expect(await goneWithin(await pidOf(workspace))).toBe(true);
    const direct = await service.submitBuild({
      workspace,
      node_id: "1",
      files: ["src/server.mjs"],
    });
    expect(direct.ok ? direct.value?.build?.passed : false).toBe(false);
    expect(await goneWithin(await pidOf(workspace))).toBe(true);
  }, 90_000);
});

const sha256Of = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

describe("an existing file source", () => {
  it("is pinned by digest, goes stale on a changed byte and is refused", async () => {
    const workspace = await createTestTempDirectory("rea-invention-v8-");
    const bytes = randomBytes(256);
    await put(workspace, "assets/.keep", "");
    await writeFile(join(workspace, "assets", "firmware.bin"), bytes);
    await startExisting(workspace, {
      kind: "file",
      path: "assets/firmware.bin",
      sha256: sha256Of(bytes),
    });

    const built = must(
      await service.submitBuild({ workspace, node_id: "1", files: [] }),
    );
    expect(built.phase).toBe("complete");
    expect(built.build?.passed).toBe(true);
    const pin = (await readLedger(workspace)).nodes["1"].build.pin;
    expect(pin.digest).toMatch(/^[0-9a-f]{64}$/u);

    const changed = Buffer.from(bytes);
    changed[0] = (changed[0]! + 1) % 256;
    await writeFile(join(workspace, "assets", "firmware.bin"), changed);
    const inspected = must(
      await service.inspect({ workspace, view: "tree", verify_files: true }),
    );
    expect(inspected.modified_nodes).toContain("1");

    const refused = must(await service.reverify({ workspace }));
    expect(refused.rebuilt).toEqual([{ node_id: "1", passed: false }]);
    expect(
      refusalRule(
        await service.submitBuild({ workspace, node_id: "1", files: [] }),
      ),
    ).toBe("existing_missing");
  }, 60_000);
});
