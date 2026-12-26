import { createHash } from "node:crypto";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import type { ToolSpec } from "../domain/invention/toolCreator.js";
import { ToolRegistry } from "./ToolRegistry.js";

const ECHO = Buffer.from(`
import { readFileSync } from "node:fs";
const input = readFileSync(0, "utf8");
console.log(JSON.stringify({ input, count: input.length }));
`);

const specFor = (
  source: Uint8Array,
  overrides: Partial<ToolSpec> = {},
): ToolSpec => ({
  id: "echo",
  description: "Echo input and its length",
  language: "javascript",
  source_sha256: createHash("sha256").update(source).digest("hex"),
  evidence_ids: [`ev_${"a".repeat(64)}`],
  cases: [
    { input: "sample", expected: { count: 6, input: "sample" } },
    { input: "", expected: { input: "", count: 0 } },
  ],
  max_ms: 5000,
  max_bytes: 4096,
  ...overrides,
});

describe("local tool registry", () => {
  it("persists accepted tools and verifies the installed artifact before running", async () => {
    const root = await createTestTempDirectory("ia-tool-registry-");
    const installed = await new ToolRegistry(root).install(specFor(ECHO), ECHO);
    const reopened = new ToolRegistry(root);
    expect(installed).toMatchObject({
      id: "echo",
      artifact_sha256: specFor(ECHO).source_sha256,
      artifact_bytes: ECHO.byteLength,
      case_count: 2,
    });
    expect(await reopened.list()).toEqual([installed]);
    expect(await reopened.run("echo", "hello")).toMatchObject({
      output: { input: "hello", count: 5 },
      elapsed_ms: expect.any(Number),
    });
    const changed = Buffer.from(ECHO);
    changed[0] = 32;
    await writeFile(join(root, "tool-echo", "installed", "tool.mjs"), changed);
    await expect(reopened.run("echo", "hello")).rejects.toThrow(
      "approved SHA-256",
    );
  });

  it("leaves a failed later case or oversized tool unpublished and cleans both stages", async () => {
    const root = await createTestTempDirectory("ia-tool-failed-");
    const registry = new ToolRegistry(root);
    const wrongLaterCase = specFor(ECHO);
    wrongLaterCase.cases[1] = { input: "", expected: null };
    await expect(registry.install(wrongLaterCase, ECHO)).rejects.toThrow(
      "case 2",
    );
    await expect(
      registry.install(specFor(ECHO, { max_bytes: ECHO.byteLength - 1 }), ECHO),
    ).rejects.toThrow("byte limit");
    expect(await registry.list()).toEqual([]);
    expect(await readdir(root)).toEqual([]);
  });

  it("does not replace a reserved ID, including concurrent accepted installs", async () => {
    const root = await createTestTempDirectory("ia-tool-concurrent-");
    await mkdir(join(root, "tool-reserved"));
    const registry = new ToolRegistry(root);
    await expect(
      registry.install(specFor(ECHO, { id: "reserved" }), ECHO),
    ).rejects.toThrow("already in use");
    const outcomes = await Promise.allSettled([
      registry.install(specFor(ECHO), ECHO),
      new ToolRegistry(root).install(specFor(ECHO), ECHO),
    ]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect((await registry.list()).map(({ id }) => id)).toEqual(["echo"]);
    expect((await readdir(root)).sort()).toEqual([
      "tool-echo",
      "tool-reserved",
    ]);
  });

  it("refuses unapproved source, invalid IDs and an elapsed deadline", async () => {
    const root = await createTestTempDirectory("ia-tool-invalid-");
    const registry = new ToolRegistry(root);
    await expect(
      registry.install(specFor(ECHO), Buffer.from("different")),
    ).rejects.toThrow("approved digest");
    await expect(registry.run("../echo", "")).rejects.toThrow();
    const slow = Buffer.from(`setTimeout(() => console.log("null"), 5000);`);
    await expect(
      registry.install(specFor(slow, { max_ms: 100 }), slow),
    ).rejects.toThrow("100 ms limit");
    expect(await readdir(root)).toEqual([]);
  });
});

it("rejects a corrupted prerequisite before running a project builder", async () => {
  const { missingTools, declareProjectTools } =
    await import("./ToolRequirements.js");
  const workspace = await createTestTempDirectory("ia-prerequisite-");
  await mkdir(join(workspace, ".ia"));
  const registry = new ToolRegistry(join(workspace, "registry"));
  await declareProjectTools({
    workspace,
    tools: [
      {
        id: "echo",
        description: "Echo",
        language: "javascript",
        reference: "Example",
        depends_on: [],
      },
    ],
  });
  expect(await missingTools(workspace, registry)).toEqual(["echo"]);
  await registry.install(specFor(ECHO), ECHO);
  expect(await missingTools(workspace, registry)).toEqual([]);
  await writeFile(
    join(workspace, "registry/tool-echo/installed/tool.mjs"),
    "changed",
  );
  await expect(missingTools(workspace, registry)).rejects.toThrow(
    "approved SHA-256",
  );
});
