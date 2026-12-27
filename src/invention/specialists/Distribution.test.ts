import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Coordinator } from "./Coordinator.js";
import { exportBundle, importBundle } from "./Distribution.js";
import { grantSchema } from "./Policy.js";

const id = "7dfa5c86-f7df-49c6-ad78-beabc7654321";
const otherId = "7bb35c86-f7df-49c6-ad78-beabc7654321";
const compat = "f".repeat(64);
const weights = Buffer.from("fixture adapter");
const sha256 = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");

let scratch: string;
let root: string;
let destination: string;
let db: DatabaseSync;
let owner: Coordinator;
let zero: string;

function data(tool: string, parent: string | null) {
  return JSON.stringify({
    adapter_sha256: sha256(weights),
    base: "d".repeat(64),
    compat,
    instruction: "Choose from the permitted operations.",
    parent,
    recipe: "qwen35-4b-bf16-r16-a32-v1",
    tool,
    version: 1,
  });
}

async function fixtureManifest(tool: string, parent: string | null) {
  const manifest = data(tool, parent);
  const release = sha256(manifest);
  const folder = join(root, tool, release);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "manifest.json"), manifest);
  await writeFile(join(folder, "adapter.safetensors"), weights);
  return release;
}

function enroll(
  options: { tool?: string; authorized?: boolean; clean?: string } = {},
) {
  const { tool = id, authorized = true, clean = zero } = options;
  owner.enroll(
    grantSchema.parse({
      id: tool,
      name: tool === id ? "fixture" : "other",
      kind: "external",
      scope: [scratch],
      operations: ["fixture"],
      effect: "read",
      revision: "a".repeat(64),
      permissions: authorized
        ? ["operate", "derived", "distribution"]
        : ["operate"],
      expires_at: Date.now() + 60_000,
      ...(authorized && { distribution_destinations: [destination] }),
    }),
    compat,
    clean,
  );
}

async function trained() {
  const learned = await fixtureManifest(id, zero);
  for (let index = 0; index < 10; index++)
    owner.learning.record(id, `private-assignment-${index}`, {
      steps: ["private training step"],
      operations: ["fixture"],
      corrections: [],
    });
  const job = owner.learning.next(id)!;
  owner.learning.install(id, job.id, learned);
  return learned;
}

beforeEach(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "ia-adapter-test-")));
  root = join(scratch, "adapters");
  destination = join(scratch, "bundle.ia");
  db = new DatabaseSync(":memory:");
  owner = new Coordinator(db, {
    seal: (value) => JSON.stringify(value),
    open: (value) => JSON.parse(value) as unknown,
  });
  zero = await fixtureManifest(id, null);
});

afterEach(async () => {
  db.close();
  await rm(scratch, { recursive: true, force: true });
});

describe("adapter bundle export", () => {
  it("exports zero by default, keeps exact files private, and never replaces a destination", async () => {
    enroll({ authorized: false });
    await expect(
      exportBundle(owner, root, id, destination, false),
    ).resolves.toEqual({ release: zero, destination, kind: "zero" });
    const original = await readFile(destination);
    await expect(
      exportBundle(owner, root, id, destination, false),
    ).rejects.toThrow("EEXIST");
    expect((await readFile(destination)).equals(original)).toBe(true);
    await expect(
      exportBundle(owner, root, id, join(root, "bundle.ia"), false),
    ).rejects.toThrow("private adapter store");
  });

  it("requires learned destination authority and exports a commitment rather than assignment IDs", async () => {
    enroll();
    const learned = await trained();
    await expect(
      exportBundle(owner, root, id, join(scratch, "denied.ia"), true),
    ).rejects.toThrow("authorize this destination");
    await expect(
      exportBundle(owner, root, id, destination, true),
    ).resolves.toEqual({ release: learned, destination, kind: "learned" });
    const packaged = await readFile(destination);
    expect(packaged.includes("lineage_sha256")).toBe(true);
    expect(packaged.includes("private training step")).toBe(false);
    expect(packaged.includes("private-assignment")).toBe(false);
    expect(packaged.includes(scratch)).toBe(false);
  });
});

describe("adapter bundle import", () => {
  it("restores only known immutable files without changing the head or training count", async () => {
    enroll();
    const learned = await trained();
    await exportBundle(owner, root, id, destination, true);
    const installed = join(root, id, learned);
    await rm(installed, { recursive: true });
    const before = owner.learning.status(id);
    await expect(importBundle(owner, root, id, destination)).resolves.toEqual({
      release: learned,
      kind: "learned",
      restored: true,
      training_credit: 0,
    });
    expect(
      (await readFile(join(installed, "adapter.safetensors"))).equals(weights),
    ).toBe(true);
    expect((await readdir(installed)).sort()).toEqual([
      "adapter.safetensors",
      "manifest.json",
    ]);
    expect(owner.learning.status(id)).toEqual(before);
    await expect(
      importBundle(owner, root, id, destination),
    ).resolves.toMatchObject({ restored: false, training_credit: 0 });
  });

  it("rejects a valid bundle from another registration and same registration without lineage", async () => {
    enroll();
    await trained();
    await exportBundle(owner, root, id, destination, true);
    enroll({ tool: otherId, clean: await fixtureManifest(otherId, null) });
    await expect(
      importBundle(owner, root, otherId, destination),
    ).rejects.toThrow("owned registration");
    const emptyDb = new DatabaseSync(":memory:");
    try {
      const emptyOwner = new Coordinator(emptyDb, owner.codec);
      emptyOwner.enroll(owner.registration(id).grant, compat, zero);
      await expect(
        importBundle(emptyOwner, root, id, destination),
      ).rejects.toThrow("authorized local lineage");
      expect(emptyOwner.learning.status(id).trained).toBe(0);
    } finally {
      emptyDb.close();
    }
  });

  it("rejects tampered weights, withdrawn lineage and symlink input", async () => {
    enroll();
    const learned = await trained();
    await exportBundle(owner, root, id, destination, true);
    const file = await readFile(destination);
    file[file.length - 1] = (file.at(-1) ?? 0) ^ 1;
    const corrupt = join(scratch, "corrupt.ia");
    await writeFile(corrupt, file);
    await expect(importBundle(owner, root, id, corrupt)).rejects.toThrow(
      "weights digest mismatch",
    );
    const alias = join(scratch, "link.ia");
    await symlink(destination, alias);
    await expect(importBundle(owner, root, id, alias)).rejects.toThrow();
    owner.revoke(id, "private-assignment-0");
    await expect(importBundle(owner, root, id, destination)).rejects.toThrow(
      "authorized local lineage",
    );
    expect(owner.learning.isUsable(id, learned)).toBe(false);
  });
});
