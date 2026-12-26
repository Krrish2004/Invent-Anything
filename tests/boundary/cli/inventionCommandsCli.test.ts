import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { registerInventionCommands } from "../../../src/cli/inventionCommands.js";
import { replayInventionEvents } from "../../../src/domain/invention/inventionEvents.js";
import { readInventionEvents } from "../../../src/invention/InventionEventLog.js";
import { InventionLedgerFile } from "../../../src/invention/InventionLedgerFile.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

type Served = {
  readonly stdout: string;
  readonly exitCode: number;
  readonly json: Record<string, unknown>;
};

const serve = async (argv: readonly string[]): Promise<Served> => {
  const cli = Cli.create("rea-invention-test", { version: "0", sync: false });
  registerInventionCommands(cli, pino({ level: "silent" }));
  let stdout = "";
  let exitCode = 0;
  await cli.serve([...argv, "--json"], {
    env: {},
    exit: (code) => {
      exitCode = code;
    },
    stdout: (text) => {
      stdout += text;
    },
  });
  const json = JSON.parse(stdout) as Record<string, unknown>;
  return { stdout, exitCode: exitCode || Number(process.exitCode ?? 0), json };
};

const start = (workspace: string) =>
  serve([
    "start-invention",
    JSON.stringify({ workspace, name: "wc", goal: "Count words." }),
  ]);

const knowledge = (workspace: string) => ({
  workspace,
  node_id: "1",
  what_it_is: "A program that counts words.",
  what_it_does: "Splits on whitespace and prints the count.",
  sources: [{ basis: "inferred", reference: "wc -w" }],
});

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention CLI commands", () => {
  it("starts with inline JSON, then inspects the tree with kebab-case flags", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const started = await start(workspace);
    expect(started.exitCode).toBe(0);
    expect(started.json).toMatchObject({ name: "wc" });
    const tree = await serve([
      "inspect-invention",
      workspace,
      "--view",
      "tree",
    ]);
    expect(tree.exitCode).toBe(0);
    expect(tree.stdout).toContain('"1"');
    const node = await serve([
      "inspect-invention",
      workspace,
      "--view",
      "tree",
      "--node-id",
      "1",
      "--verify-files",
    ]);
    expect(node.exitCode).toBe(0);
  });

  it("records knowledge from a JSON file path", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect((await start(workspace)).exitCode).toBe(0);
    const file = join(workspace, "request.json");
    await writeFile(file, JSON.stringify(knowledge(workspace)));
    const recorded = await serve(["record-invention-knowledge", file]);
    expect(recorded.exitCode).toBe(0);
    expect(recorded.json).toMatchObject({ name: "wc" });
  });

  it("persists --architecture-first and replays it from the start event", async () => {
    const workspace = await createTestTempDirectory("ia-invention-");
    const started = await serve([
      "start-invention",
      JSON.stringify({ workspace, name: "wc", goal: "Count words." }),
      "--architecture-first",
    ]);
    expect(started.exitCode).toBe(0);
    const ledger = await new InventionLedgerFile().read(workspace, "test");
    const events = await readInventionEvents(workspace, "test");
    expect(ledger).toMatchObject({
      ok: true,
      value: { architecture_first: true },
    });
    if (!events.ok) throw events.error;
    expect(replayInventionEvents(events.value)).toEqual(ledger);
  });

  it("rejects a start when --architecture-first disagrees with JSON", async () => {
    const workspace = await createTestTempDirectory("ia-invention-");
    const started = await serve([
      "start-invention",
      JSON.stringify({
        workspace,
        name: "wc",
        goal: "Count words.",
        architecture_first: false,
      }),
      "--architecture-first",
    ]);
    expect(started.exitCode).toBe(1);
    expect(started.json).toMatchObject({
      message: expect.stringContaining("conflicts with architecture_first"),
    });
    expect(await new InventionLedgerFile().read(workspace, "test")).toEqual({
      ok: true,
      value: null,
    });
  });

  it("projects a rule violation as an error with a non-zero exit", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect((await start(workspace)).exitCode).toBe(0);
    const decided = await serve([
      "decide-invention-node",
      JSON.stringify({
        workspace,
        node_id: "1",
        decision: {
          kind: "atomic_fact",
          statement: "Words are whitespace separated.",
          sources: [{ basis: "inferred", reference: "wc -w" }],
        },
      }),
    ]);
    expect(decided.exitCode).not.toBe(0);
    expect(decided.json).toHaveProperty("code");
    expect(JSON.stringify(decided.json)).toContain("knowledge");
  });

  it("reports a missing workspace ledger as a failure", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const inspected = await serve(["inspect-invention", workspace]);
    expect(inspected.exitCode).not.toBe(0);
  });

  it("rejects malformed JSON requests", async () => {
    const submitted = await serve(["submit-invention-build", "{not json"]);
    expect(submitted.exitCode).not.toBe(0);
  });

  it("re-hashes built files only when --verify-files is passed", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect((await start(workspace)).exitCode).toBe(0);
    const plain = await serve(["inspect-invention", workspace]);
    expect(plain.exitCode).toBe(0);
    expect(plain.json).not.toHaveProperty("modified_nodes");
    const verified = await serve([
      "inspect-invention",
      workspace,
      "--verify-files",
    ]);
    expect(verified.exitCode).toBe(0);
    expect(verified.json).toHaveProperty("modified_nodes");
  });

  it("passes --node-id through so --view node returns that node", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect((await start(workspace)).exitCode).toBe(0);
    const node = await serve([
      "inspect-invention",
      workspace,
      "--view",
      "node",
      "--node-id",
      "1",
    ]);
    expect(node.exitCode).toBe(0);
    expect(JSON.stringify(node.json)).toContain("Count words.");
    const missing = await serve([
      "inspect-invention",
      workspace,
      "--view",
      "node",
    ]);
    expect(missing.exitCode).not.toBe(0);
  });
});
