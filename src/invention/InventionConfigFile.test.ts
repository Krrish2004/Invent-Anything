import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  readInventionConfig,
  writeInventionConfig,
} from "./InventionConfigFile.js";

const plant = async (text: string): Promise<string> => {
  const workspace = await createTestTempDirectory("rea-invention-");
  await mkdir(join(workspace, ".ia"));
  await writeFile(join(workspace, ".ia", "config.json"), text, "utf8");
  return workspace;
};

const refusal = async (text: string): Promise<string> => {
  const result = await readInventionConfig(await plant(text), "op");
  if (result.ok) throw new Error("expected a refusal");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  return (result.error as AnalysisInputError).userMessage ?? "";
};

describe("readInventionConfig", () => {
  it("reads an empty config when the file is missing", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await readInventionConfig(workspace, "op")).toEqual({
      ok: true,
      value: {},
    });
  });

  it("reads a valid test runner", async () => {
    const config = {
      test_runner: {
        command: ["npx", "vitest", "run"],
        focused_command: ["npm", "run", "test:local", "--"],
        focused_pattern: "^src/",
      },
    };
    const result = await readInventionConfig(
      await plant(JSON.stringify(config)),
      "op",
    );
    expect(result).toEqual({ ok: true, value: config });
  });

  it("reads an exclusive setting and refuses an unknown one", async () => {
    const config = { test_runner: { command: ["t"], exclusive: "all" } };
    const result = await readInventionConfig(
      await plant(JSON.stringify(config)),
      "op",
    );
    expect(result).toEqual({ ok: true, value: config });
    expect(
      await refusal('{"test_runner":{"command":["t"],"exclusive":"some"}}'),
    ).toContain("config schema");
  });

  it("reads a batch with its own command", async () => {
    const config = {
      test_runner: {
        command: ["npm", "run", "test:local", "--"],
        batch: {
          command: ["npx", "vitest", "run", "--project", "domain"],
          args: ["--reporter=json", "--outputFile={report}"],
          format: "vitest-json",
        },
      },
    };
    const result = await readInventionConfig(
      await plant(JSON.stringify(config)),
      "op",
    );
    expect(result).toEqual({ ok: true, value: config });
  });

  it("refuses invalid JSON", async () => {
    expect(await refusal("{nope")).toContain("not valid JSON");
  });

  it("refuses unknown keys", async () => {
    expect(await refusal('{"other":1}')).toContain("config schema");
  });

  it("refuses an empty command", async () => {
    expect(await refusal('{"test_runner":{"command":[]}}')).toContain(
      "test_runner.command",
    );
  });

  it("refuses more than 64 command items", async () => {
    const command = Array.from({ length: 65 }, () => "x");
    expect(
      await refusal(JSON.stringify({ test_runner: { command } })),
    ).toContain("test_runner.command");
  });

  it("refuses a focused pattern that is not a regular expression", async () => {
    const text = JSON.stringify({
      test_runner: { command: ["t"], focused_pattern: "(" },
    });
    expect(await refusal(text)).toContain("focused_pattern");
  });
});

describe("writeInventionConfig", () => {
  it("writes a config that reads back", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const config = { test_runner: { command: ["go", "test"] } };
    expect(await writeInventionConfig(workspace, config, "op")).toEqual({
      ok: true,
      value: null,
    });
    expect(await readInventionConfig(workspace, "op")).toEqual({
      ok: true,
      value: config,
    });
    const text = await readFile(join(workspace, ".ia", "config.json"), "utf8");
    expect(text.endsWith("\n")).toBe(true);
  });

  it("refuses a config that breaks the schema and writes nothing", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const result = await writeInventionConfig(
      workspace,
      { test_runner: { command: [] } },
      "op",
    );
    expect(result.ok).toBe(false);
    expect((await readInventionConfig(workspace, "op")).ok).toBe(true);
    await expect(
      readFile(join(workspace, ".ia", "config.json"), "utf8"),
    ).rejects.toThrow();
  });

  it("refuses a missing workspace", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const result = await writeInventionConfig(
      join(workspace, "nope"),
      {},
      "op",
    );
    if (result.ok) throw new Error("expected a refusal");
    expect(result.error).toBeInstanceOf(AnalysisInputError);
  });
});

describe("batch, builder and registries", () => {
  const full = {
    test_runner: {
      command: ["npx", "vitest", "run"],
      batch: { args: ["--outputFile={report}"], format: "junit" },
    },
    builder: {
      command: ["claude", "-p"],
      concurrency: 3,
      timeout_ms: 1000,
      attempts: 1,
    },
    registries: ["npm", "pypi", "crates", "github"],
  };

  it("writes and reads them back", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(
      (await writeInventionConfig(workspace, full as never, "op")).ok,
    ).toBe(true);
    expect(await readInventionConfig(workspace, "op")).toEqual({
      ok: true,
      value: full,
    });
  });

  it("reads and writes a claude preset and refuses both or neither", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const builder = { preset: "claude" as const, model: "opus" };
    expect((await writeInventionConfig(workspace, { builder }, "op")).ok).toBe(
      true,
    );
    expect(await readInventionConfig(workspace, "op")).toEqual({
      ok: true,
      value: {
        builder: {
          ...builder,
          concurrency: 1,
          timeout_ms: 600000,
          attempts: 2,
        },
      },
    });
    for (const text of [
      '{"builder":{"command":["b"],"preset":"claude"}}',
      '{"builder":{"concurrency":2}}',
      '{"builder":{"preset":"claude","model":""}}',
    ])
      expect((await readInventionConfig(await plant(text), "op")).ok).toBe(
        false,
      );
  });

  it("fills builder defaults", async () => {
    const result = await readInventionConfig(
      await plant('{"builder":{"command":["b"]}}'),
      "op",
    );
    expect(result).toEqual({
      ok: true,
      value: {
        builder: {
          command: ["b"],
          concurrency: 1,
          timeout_ms: 600000,
          attempts: 2,
        },
      },
    });
  });

  it.each([
    [
      '{"test_runner":{"command":["t"],"batch":{"args":[],"format":"junit"}}}',
      "batch",
    ],
    [
      '{"test_runner":{"command":["t"],"batch":{"args":["a"],"format":"tap"}}}',
      "batch",
    ],
    ['{"builder":{"command":["b"],"concurrency":4}}', "concurrency"],
    ['{"builder":{"command":["b"],"timeout_ms":10}}', "timeout_ms"],
    ['{"builder":{"command":["b"],"attempts":0}}', "attempts"],
    ['{"registries":["npm","npm"]}', "registries"],
    ['{"registries":["maven"]}', "registries"],
  ])("refuses %s", async (text, where) => {
    expect(await refusal(text)).toContain(where);
  });
});

describe("model length and failure messages", () => {
  it("accepts models of 1 and 64 characters and refuses 0 and 65", async () => {
    const builder = (length: number) =>
      JSON.stringify({
        builder: { preset: "claude", model: "m".repeat(length) },
      });
    expect((await readInventionConfig(await plant(builder(64)), "op")).ok).toBe(
      true,
    );
    expect((await readInventionConfig(await plant(builder(1)), "op")).ok).toBe(
      true,
    );
    expect(await refusal(builder(0))).toContain("builder.model");
    expect(await refusal(builder(65))).toContain("builder.model");
  });

  it("carries the error code when the config cannot be read or written", async () => {
    const workspace = await plant("{}");
    await rm(join(workspace, ".ia", "config.json"));
    await mkdir(join(workspace, ".ia", "config.json"));
    const read = await readInventionConfig(workspace, "op");
    if (read.ok) throw new Error("expected a refusal");
    expect((read.error as AnalysisInputError).userMessage).toBe(
      `Cannot read config ${join(workspace, ".ia", "config.json")}: EISDIR`,
    );
    const file = join(workspace, "file");
    await writeFile(file, "x");
    const written = await writeInventionConfig(file, {}, "op");
    if (written.ok) throw new Error("expected a refusal");
    expect((written.error as AnalysisInputError).userMessage).toContain(
      "is not a directory",
    );
  });
});

describe("planner panels, reviewer and test limits", () => {
  it("validates defaults on read and preserves them on write", async () => {
    const workspace = await plant(
      '{"planner":{"preset":"claude","panel":{}},"reviewer":{"preset":"claude","lenses":["facts"]},"test_limits":{"retries":0}}',
    );
    const loaded = await readInventionConfig(workspace, "op");
    expect(loaded).toMatchObject({
      ok: true,
      value: {
        planner: { panel: { size: 3, depth: 1 } },
        reviewer: {
          preset: "claude",
          lenses: ["facts"],
          concurrency: 1,
          timeout_ms: 600_000,
          completeness: true,
        },
        test_limits: { retries: 0 },
      },
    });
    if (!loaded.ok) throw loaded.error;
    expect(await writeInventionConfig(workspace, loaded.value, "op")).toEqual({
      ok: true,
      value: null,
    });
    expect(await readInventionConfig(workspace, "op")).toEqual(loaded);
  });

  it.each([
    [
      '{"planner":{"preset":"claude","panel":{"size":6}}}',
      "planner.panel.size",
    ],
    ['{"reviewer":{"preset":"claude","lenses":["x"]}}', "reviewer.lenses"],
    ['{"reviewer":{"lenses":[]}}', "give exactly one of command and preset"],
    ['{"test_limits":{"retries":9}}', "test_limits.retries"],
  ])("refuses invalid config %s", async (text, message) => {
    expect(await refusal(text)).toContain(message);
  });
});

describe("registries bound", () => {
  it("accepts four registries and refuses five with the size message", async () => {
    const four = '{"registries":["npm","pypi","crates","github"]}';
    expect((await readInventionConfig(await plant(four), "op")).ok).toBe(true);
    const five = '{"registries":["npm","pypi","crates","github","npm"]}';
    expect(await refusal(five)).toMatch(/<=\s?4|at most 4/);
  });

  it("bounds small_model to 1 through 64 characters", async () => {
    const read = async (length: number) =>
      (
        await readInventionConfig(
          await plant(
            JSON.stringify({
              builder: { preset: "claude", small_model: "m".repeat(length) },
            }),
          ),
          "op",
        )
      ).ok;
    expect(await read(1)).toBe(true);
    expect(await read(64)).toBe(true);
    expect(await read(0)).toBe(false);
    expect(await read(65)).toBe(false);
  });
});
