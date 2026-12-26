import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerInventionCommands } from "../../../src/cli/inventionCommands.js";
import { registerInventionMaintenanceCommands } from "../../../src/cli/inventionMaintenanceCommands.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

type Served = {
  readonly exitCode: number;
  readonly json: Record<string, unknown>;
};

const serve = async (argv: readonly string[]): Promise<Served> => {
  const cli = Cli.create("rea-invention-maintenance", {
    version: "0",
    sync: false,
  });
  const logger = pino({ level: "silent" });
  registerInventionCommands(cli, logger);
  registerInventionMaintenanceCommands(cli, logger);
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
  const workspace = await createTestTempDirectory("rea-invention-");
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

describe("invention maintenance CLI commands", () => {
  it("verify-invention prints ok and exits zero for a consistent invention", async () => {
    const workspace = await started();
    const verified = await serve([
      "verify-invention",
      JSON.stringify({ workspace }),
    ]);
    expect(verified.exitCode).toBe(0);
    expect(verified.json["verification"]).toEqual({ ok: true, problems: [] });
  });

  it("verify-invention prints its result and exits non-zero when not ok", async () => {
    const workspace = await started();
    const ledgerPath = join(workspace, ".ia", "invention.json");
    const ledger = JSON.parse(await readFile(ledgerPath, "utf8")) as {
      name: string;
    };
    await writeFile(ledgerPath, JSON.stringify({ ...ledger, name: "drifted" }));
    const verified = await serve([
      "verify-invention",
      JSON.stringify({ workspace }),
    ]);
    expect(verified.exitCode).toBe(1);
    expect(verified.json["verification"]).toMatchObject({ ok: false });
  });

  it("reverify-invention reports nothing to rebuild on a fresh invention", async () => {
    const workspace = await started();
    const reverified = await serve([
      "reverify-invention",
      JSON.stringify({ workspace }),
    ]);
    expect(reverified.exitCode).toBe(0);
    expect(reverified.json["rebuilt"]).toEqual([]);
  });

  it("extend-invention-tree projects a missing ledger as a failure", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const extended = await serve([
      "extend-invention-tree",
      JSON.stringify({ workspace, files: ["src/a.ts"] }),
    ]);
    expect(extended.exitCode).not.toBe(0);
  });

  it("survey-invention-tests rejects malformed JSON", async () => {
    const surveyed = await serve(["survey-invention-tests", "{not json"]);
    expect(surveyed.exitCode).not.toBe(0);
  });

  it("adopt-invention projects a missing ledger as a failure", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const adopted = await serve([
      "adopt-invention",
      JSON.stringify({ workspace, files: ["src/a.ts"] }),
    ]);
    expect(adopted.exitCode).not.toBe(0);
  });

  it("adopt-invention previews placements and decisions without writing", async () => {
    const workspace = await started();
    const facts = {
      what_it_is: "A part.",
      what_it_does: "Does a thing.",
      sources: [{ basis: "inferred", reference: "test" }],
    };
    const call = async (name: string, body: Record<string, unknown>) =>
      expect(
        (await serve([name, JSON.stringify({ workspace, ...body })])).exitCode,
      ).toBe(0);
    await call("record-invention-knowledge", { node_id: "1", ...facts });
    await call("decide-invention-node", {
      node_id: "1",
      decision: {
        kind: "split",
        glue: "a feeds the rest.",
        children: [
          { title: "Part a", goal: "Make a." },
          { title: "Part c", goal: "Make c." },
        ],
      },
    });
    await call("record-invention-knowledge", { node_id: "1.1", ...facts });
    await call("decide-invention-node", {
      node_id: "1.1",
      decision: {
        kind: "buildable",
        interface: "a(): number",
        approach: "Return one.",
        test_plan: "a returns one.",
        estimated_loc: 5,
        depends_on: [],
        files: ["src/a.ts"],
        prior_art: "none",
      },
    });
    await mkdir(join(workspace, "src"), { recursive: true });
    await writeFile(join(workspace, "src", "a.ts"), "export const a = 1;\n");
    await writeFile(
      join(workspace, "src", "b.ts"),
      'import { a } from "./a.js";\nexport const b = a + 1;\n',
    );
    const ledgerPath = join(workspace, ".ia", "invention.json");
    const before = await readFile(ledgerPath, "utf8");
    const adopted = await serve([
      "adopt-invention",
      JSON.stringify({ workspace, files: ["src/b.ts"] }),
    ]);
    expect(await readFile(ledgerPath, "utf8")).toBe(before);
    expect(adopted.exitCode).toBe(0);
    expect(adopted.json["placements"]).toHaveLength(1);
    expect(adopted.json["adopted"]).toMatchObject([{ path: "src/b.ts" }]);
  });

  it("adopt-invention rejects malformed JSON", async () => {
    const adopted = await serve(["adopt-invention", "{not json"]);
    expect(adopted.exitCode).not.toBe(0);
  });
});

describe("invention maintenance CLI commands added in v6 and v7", () => {
  it("configure-invention previews then writes an explicit runner without a ledger", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const test_runner = { command: ["npx", "vitest", "run"] };
    const preview = await serve([
      "configure-invention",
      JSON.stringify({ workspace, test_runner }),
    ]);
    expect(preview.exitCode).toBe(0);
    expect(preview.json["config"]).toEqual({ test_runner });
    await expect(
      readFile(join(workspace, ".ia", "config.json"), "utf8"),
    ).rejects.toThrow();
    const applied = await serve([
      "configure-invention",
      JSON.stringify({ workspace, test_runner, apply: true }),
    ]);
    expect(applied.exitCode).toBe(0);
    expect(
      JSON.parse(await readFile(join(workspace, ".ia", "config.json"), "utf8")),
    ).toEqual({ test_runner });
  });

  it("tidy-invention-tree previews nothing on a fresh invention", async () => {
    const workspace = await started();
    const tidied = await serve([
      "tidy-invention-tree",
      JSON.stringify({ workspace }),
    ]);
    expect(tidied.exitCode).toBe(0);
    expect(tidied.json["tidied"] ?? []).toEqual([]);
  });

  it("dispatch-invention refuses a workspace with no builder configured", async () => {
    const workspace = await started();
    const dispatched = await serve([
      "dispatch-invention",
      JSON.stringify({ workspace }),
    ]);
    expect(dispatched.exitCode).not.toBe(0);
    expect(JSON.stringify(dispatched.json)).toContain("builder");
  });
});

describe("invention hardening and repair CLI commands", () => {
  it.each([
    ["harden-invention", {}],
    ["repair-invention", { apply: true }],
  ] as const)("%s reports an unconfigured builder", async (command, input) => {
    const workspace = await started();
    const refused = await serve([
      command,
      JSON.stringify({ workspace, ...input }),
      "--progress",
    ]);
    expect(refused.exitCode).not.toBe(0);
    expect(JSON.stringify(refused.json)).toContain(
      "Declare builder in .ia/config.json",
    );
  });
});

const stderrLines = async <T>(task: () => Promise<T>) => {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation(((
    chunk: string | Uint8Array,
  ) => {
    chunks.push(String(chunk));
    return true;
  }) as never);
  try {
    const value = await task();
    const events = chunks
      .join("")
      .split("\n")
      .filter((line) => line.startsWith('{"at"'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    return { value, events };
  } finally {
    spy.mockRestore();
  }
};

describe("--progress", () => {
  it("adopt-invention writes progress JSON lines to stderr only with the flag", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(join(workspace, "src"), { recursive: true });
    await writeFile(join(workspace, "src", "a.ts"), "export const a = 1;\n");
    await writeFile(
      join(workspace, "src", "b.ts"),
      'import { a } from "./a.js";\nexport const b = a + 1;\n',
    );
    const argv = [
      "adopt-invention",
      JSON.stringify({ workspace, files: ["src/a.ts", "src/b.ts"] }),
    ];
    const quiet = await stderrLines(() => serve(argv));
    expect(quiet.value.exitCode).toBe(0);
    expect(quiet.events).toEqual([]);
    const loud = await stderrLines(() => serve([...argv, "--progress"]));
    expect(loud.value.exitCode).toBe(0);
    expect(loud.value.json["proposal"]).toBeDefined();
    expect(loud.events.map((e) => e["event"])).toEqual(["proposed"]);
    expect(loud.events[0]).toMatchObject({ operation: "adopt_invention" });
  });

  it("reverify-invention accepts --progress and keeps stdout one result", async () => {
    const workspace = await started();
    const loud = await stderrLines(() =>
      serve([
        "reverify-invention",
        JSON.stringify({ workspace }),
        "--progress",
      ]),
    );
    expect(loud.value.exitCode).toBe(0);
    expect(loud.value.json["rebuilt"]).toEqual([]);
  });
});
