import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { registerInventionAgentCommands } from "../../../src/cli/inventionAgentCommands.js";
import { registerInventionCommands } from "../../../src/cli/inventionCommands.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

type Served = {
  readonly exitCode: number;
  readonly json: Record<string, unknown>;
};

const serve = async (argv: readonly string[]): Promise<Served> => {
  const cli = Cli.create("rea-invention-agents", { version: "0", sync: false });
  const logger = pino({ level: "silent" });
  registerInventionCommands(cli, logger);
  registerInventionAgentCommands(cli, logger);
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
  return { exitCode: exitCode || Number(process.exitCode ?? 0), json };
};

const started = async () => {
  const workspace = await createTestTempDirectory("rea-invention-agents-");
  const result = await serve([
    "start-invention",
    JSON.stringify({ workspace, name: "wc", goal: "Count words." }),
  ]);
  expect(result.exitCode).toBe(0);
  return workspace;
};

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention agent CLI commands", () => {
  it("gather-invention-knowledge drafts knowledge from a source file and applies it", async () => {
    const workspace = await started();
    await mkdir(join(workspace, "src"), { recursive: true });
    await writeFile(
      join(workspace, "src", "count.ts"),
      "/** Counts the words of a text. */\nexport const count = (text: string): number => text.split(/\\s+/u).length;\n",
    );
    const request = { workspace, node_id: "1", source: "src/count.ts" };
    const draft = await serve([
      "gather-invention-knowledge",
      JSON.stringify(request),
    ]);
    expect(draft.exitCode).toBe(0);
    expect(JSON.stringify(draft.json.gathered)).toContain("Counts the words");
    const applied = await serve([
      "gather-invention-knowledge",
      JSON.stringify({ ...request, apply: true }),
    ]);
    expect(applied.exitCode).toBe(0);
    expect(applied.json.revision).toBe(2);
  });

  it("claim-invention-node refuses with nothing_to_claim on a new invention", async () => {
    const workspace = await started();
    const claimed = await serve([
      "claim-invention-node",
      JSON.stringify({ workspace, agent: "builder-a" }),
    ]);
    expect(claimed.exitCode).not.toBe(0);
    expect(claimed.json.message).toBe(
      "No ready_to_build or stale node is free to claim.",
    );
    expect(JSON.stringify(claimed.json.details)).toContain("nothing_to_claim");
  });

  it("search-invention-catalog finds nothing in an empty catalog and publish refuses an unfinished invention", async () => {
    const workspace = await started();
    const catalog = join(workspace, "catalog.jsonl");
    const searched = await serve([
      "search-invention-catalog",
      JSON.stringify({ catalog, query: "count words" }),
    ]);
    expect(searched.exitCode).toBe(0);
    expect(searched.json.catalog_matches).toEqual([]);
    const published = await serve([
      "publish-invention-to-catalog",
      JSON.stringify({ workspace, catalog }),
    ]);
    expect(published.json.published ?? 0).toBe(0);
  });

  it("projects a malformed request as an invalid request", async () => {
    const result = await serve(["claim-invention-node", "{not json"]);
    expect(result.exitCode).not.toBe(0);
    expect(result.json.code).toBe("invalid_request");
  });
});
