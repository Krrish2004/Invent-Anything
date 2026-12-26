import { describe, expect, it } from "vitest";
import {
  describeExistingSource,
  existingBuildOutcome,
} from "./inventionExisting.js";
import {
  inventionBuildSchema,
  inventionLedgerSchema,
} from "./inventionLedger.js";
import { inventionExistingSourceSchema } from "./inventionExistingSource.js";
import type { InventionExistingSource } from "./inventionExistingSource.js";
import { inventionEventSchema } from "./inventionEvents.js";

const rev = "a".repeat(40);
const sha = "b".repeat(64);
const sources: InventionExistingSource[] = [
  { kind: "package", ecosystem: "npm", name: "zod", version: "4.1.0" },
  { kind: "git", url: "https://x/y.git", rev, path: "sub/dir" },
  {
    kind: "tool",
    name: "qemu",
    version_command: ["qemu", "--version"],
    version: "9.0",
  },
  { kind: "image", ref: "docker.io/x", digest: `sha256:${sha}` },
  { kind: "file", path: "boot/kernel.img", sha256: sha },
];

describe("inventionExistingSourceSchema", () => {
  it.each(sources)("accepts a $kind source", (source) => {
    expect(inventionExistingSourceSchema.parse(source)).toEqual(source);
  });

  it.each([
    { kind: "git", url: "u", rev: "abc" },
    { kind: "git", url: "u", rev: "A".repeat(40) },
    { kind: "git", url: "u", rev, path: "/abs" },
    { kind: "git", url: "u", rev, path: "../up" },
    { kind: "image", ref: "r", digest: sha },
    { kind: "file", path: "/abs/k.img", sha256: sha },
    { kind: "file", path: "../k.img", sha256: sha },
    { kind: "file", path: "a/../../k.img", sha256: sha },
    { kind: "file", path: "k.img", sha256: `sha256:${sha}` },
    { kind: "file", path: "k.img", sha256: "B".repeat(64) },
    { kind: "file", path: "k.img", sha256: sha, extra: 1 },
    { kind: "image", ref: "r", digest: `sha256:${"b".repeat(63)}` },
    { kind: "package", ecosystem: "nuget", name: "n", version: "1" },
    { kind: "package", ecosystem: "npm", name: "", version: "1" },
    { kind: "package", ecosystem: "npm", name: "n", version: "1", extra: 1 },
    { kind: "tool", name: "t", version_command: [], version: "1" },
    {
      kind: "tool",
      name: "t",
      version_command: Array(17).fill("x"),
      version: "1",
    },
  ])("refuses %j", (bad) => {
    expect(inventionExistingSourceSchema.safeParse(bad).success).toBe(false);
  });
});

describe("describeExistingSource", () => {
  it("names every kind", () => {
    expect(sources.map(describeExistingSource)).toEqual([
      "npm package zod@4.1.0",
      `git https://x/y.git at ${rev}`,
      "tool qemu 9.0",
      `image docker.io/x@sha256:${sha}`,
      `file boot/kernel.img sha256 ${sha}`,
    ]);
  });
});

describe("existingBuildOutcome", () => {
  const pin = { digest: sha, detail: "bun.lock entry" };

  it("passes with a pin and no files", () => {
    const result = existingBuildOutcome(sources[0]!, pin, 7, "1.1");
    if (!result.ok) throw new Error("expected ok");
    expect(result.value).toEqual({
      passed: true,
      files: [],
      test_files: [],
      test_command: ["ia-pin", "package", "zod", "4.1.0"],
      exit_code: 0,
      duration_ms: 7,
      interface_digest: sha,
      pin,
    });
  });

  it("builds the command of each kind", () => {
    const commands = sources.map((source) => {
      const result = existingBuildOutcome(source, pin, 0, "1");
      return result.ok ? result.value.test_command : [];
    });
    expect(commands.map((c) => c.slice(0, 3))).toEqual([
      ["ia-pin", "package", "zod"],
      ["ia-pin", "git", "https://x/y.git"],
      ["ia-pin", "tool", "qemu"],
      ["ia-pin", "image", "docker.io/x"],
      ["ia-pin", "file", "boot/kernel.img"],
    ]);
    expect(commands.map((c) => c[3])).toEqual([
      "4.1.0",
      rev,
      "9.0",
      `sha256:${sha}`,
      sha,
    ]);
  });

  it("refuses with existing_missing and no pin", () => {
    const result = existingBuildOutcome(sources[0]!, null, 1, "1.2");
    if (result.ok) throw new Error("expected a violation");
    expect(result.error).toEqual({
      rule: "existing_missing",
      node_id: "1.2",
      message:
        "npm package zod@4.1.0 is not pinned in the workspace: no pin found",
    });
  });

  it("carries the detail of a missing pin", () => {
    const result = existingBuildOutcome(
      sources[0]!,
      { detail: "lock has 4.0.0" },
      1,
      "1",
    );
    if (result.ok) throw new Error("expected a violation");
    expect(result.error.message).toContain(": lock has 4.0.0");
  });

  it("yields a build the ledger and event schemas accept", () => {
    const result = existingBuildOutcome(sources[1]!, pin, 3, "1");
    if (!result.ok) throw new Error("expected ok");
    const build = {
      ...result.value,
      build_id: 2,
      attempts: 1,
      loc: 0,
      upstream_build_ids: [],
    };
    expect(inventionBuildSchema.parse(build).pin).toEqual(pin);
    const event = {
      revision: 2,
      at: "2026-01-01T00:00:00Z",
      operation: "record_build",
      command: { kind: "record_build", node_id: "1", outcome: result.value },
    };
    expect(inventionEventSchema.parse(event)).toEqual(event);
    expect(
      inventionBuildSchema.safeParse({
        ...build,
        pin: { digest: "x", detail: "d" },
      }).success,
    ).toBe(false);
    expect(inventionLedgerSchema).toBeDefined();
  });
});
