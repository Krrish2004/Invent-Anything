import { spawnSync } from "node:child_process";
import { stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { compileRust, executeTool } from "./ToolRuntime.js";

const javascriptTool = async (source: string) => {
  const workspace = await createTestTempDirectory("ia-tool-runtime-");
  const path = join(workspace, "fixture with spaces.mjs");
  await writeFile(path, source);
  return path;
};

const rustAvailable =
  spawnSync("rustc", ["--version"], { stdio: "ignore", timeout: 5_000 })
    .status === 0;

describe("trusted tool runtime", () => {
  it("passes plain UTF-8 on stdin to JavaScript without inheriting credentials", async () => {
    const path = await javascriptTool(`
      import { readFileSync } from 'node:fs';
      process.stdout.write(JSON.stringify({
        input: readFileSync(0, 'utf8'),
        credentialPresent: 'IA_TOOL_TEST_CREDENTIAL' in process.env,
      }));
    `);
    const input = "résumé 🦀\n\t";
    const key = "IA_TOOL_TEST_CREDENTIAL";
    const previous = process.env[key];
    process.env[key] = "test-only";
    try {
      const result = await executeTool(path, "javascript", input);
      expect(result.output).toEqual({ input, credentialPresent: false });
      expect(result.elapsed_ms).toBeGreaterThanOrEqual(0);
    } finally {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    }
  });

  it.runIf(rustAvailable)(
    "compiles and executes a standard-library Rust tool",
    async () => {
      const workspace = await createTestTempDirectory("ia-tool-rust-");
      const source = join(workspace, "fixture with spaces.rs");
      const output = join(
        workspace,
        process.platform === "win32" ? "fixture.exe" : "fixture",
      );
      await writeFile(
        source,
        String.raw`
      use std::io::{self, Read};
      fn main() -> io::Result<()> {
        let mut input = String::new();
        io::stdin().read_to_string(&mut input)?;
        println!("{{\"chars\":{}}}", input.chars().count());
        Ok(())
      }
    `,
      );
      await compileRust(source, output);
      expect((await executeTool(output, "rust", "é🦀\n")).output).toEqual({
        chars: 3,
      });
    },
  );

  it.each([
    ["process.stdout.write('true false');", "one JSON value"],
    [
      "process.stdout.write(Buffer.from([0x22, 0xff, 0x22]));",
      "not valid UTF-8",
    ],
  ])("rejects invalid JSON output from %s", async (source, message) => {
    const path = await javascriptTool(source);
    await expect(executeTool(path, "javascript", "")).rejects.toThrow(message);
  });

  it("refuses nonzero exit even with valid JSON stdout", async () => {
    const path = await javascriptTool(
      "console.log('true'); process.exitCode = 7;",
    );
    await expect(executeTool(path, "javascript", "")).rejects.toMatchObject({
      reason: "process",
      snapshot: { exitCode: 7 },
    });
  });

  it("refuses output exceeding either stream's budget", async () => {
    const stdout = await javascriptTool(
      "console.log(JSON.stringify('x'.repeat(1024 * 1024)));",
    );
    const stderr = await javascriptTool(
      "console.error('x'.repeat(64 * 1024)); console.log('true');",
    );
    await expect(executeTool(stdout, "javascript", "")).rejects.toMatchObject({
      reason: "output-limit",
    });
    await expect(executeTool(stderr, "javascript", "")).rejects.toMatchObject({
      reason: "output-limit",
    });
  });

  it("rejects excess input and unpaired surrogates before attempting launch", async () => {
    await expect(
      executeTool("missing.mjs", "javascript", "x".repeat(65_537)),
    ).rejects.toThrow("65536 characters");
    await expect(
      executeTool("missing.mjs", "javascript", "\ud800"),
    ).rejects.toThrow("UTF-8");
  });

  it("cancels a running tool through owned process cleanup", async () => {
    const path = await javascriptTool(`
      import { writeFileSync } from 'node:fs';
      writeFileSync('started', '');
      setInterval(() => {}, 1000);
    `);
    const controller = new AbortController();
    const result = executeTool(path, "javascript", "", controller.signal);
    try {
      await Promise.all([
        expect(result).rejects.toMatchObject({
          reason: "cancelled",
          cleanupFailure: null,
        }),
        vi
          .waitFor(() => stat(join(dirname(path), "started")), {
            timeout: 4_000,
          })
          .then(() => controller.abort()),
      ]);
    } finally {
      controller.abort();
      await result.catch(() => undefined);
    }
  });

  it("stops a tool at the execution deadline", async () => {
    const path = await javascriptTool("setInterval(() => {}, 1000);");
    await expect(executeTool(path, "javascript", "")).rejects.toMatchObject({
      reason: "timeout",
      cleanupFailure: null,
    });
  }, 20_000);
});
