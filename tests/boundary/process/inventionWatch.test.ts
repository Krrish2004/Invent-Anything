import { execFile, spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, onTestFinished } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const run = promisify(execFile);
const TEST_TIMEOUT_MS = 60_000;
const LINE_TIMEOUT_MS = 20_000;

const fixture = async () => {
  const workspace = await createTestTempDirectory("rea-invention-watch-");
  await mkdir(join(workspace, "src"));
  await writeFile(
    join(workspace, "package.json"),
    JSON.stringify({ type: "module", scripts: { test: "node --test" } }),
  );
  await writeFile(
    join(workspace, "src/add.js"),
    "export const add = (a, b) => a + b;\n",
  );
  await writeFile(
    join(workspace, "src/add.test.js"),
    [
      'import { test } from "node:test";',
      'import assert from "node:assert/strict";',
      'import { add } from "./add.js";',
      'test("add", () => assert.equal(add(1, 2), 3));',
      "",
    ].join("\n"),
  );
  await run(process.execPath, [
    "scripts/ia.mjs",
    "adopt-invention",
    JSON.stringify({ workspace, files: ["src/add.js"], apply: true }),
    "--json",
  ]);
  return workspace;
};

it.skipIf(process.platform === "win32")(
  "watch-invention reverifies after a change, prints one line per run and exits 0 on SIGTERM",
  async () => {
    const workspace = await fixture();
    const child = spawn(
      process.execPath,
      ["scripts/ia.mjs", "watch-invention", workspace, "--debounce-ms", "100"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const closed = new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code));
    });
    onTestFinished(async () => {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL");
      await closed;
    });
    let buffer = "";
    const lines: string[] = [];
    let wake: (() => void) | undefined;
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      for (
        let end = buffer.indexOf("\n");
        end >= 0;
        end = buffer.indexOf("\n")
      ) {
        lines.push(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
      }
      wake?.();
    });
    const nextJsonLine = async (): Promise<Record<string, unknown>> => {
      const deadline = Date.now() + LINE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const line = lines.shift();
        if (line?.startsWith("{") === true)
          return JSON.parse(line) as Record<string, unknown>;
        if (line === undefined)
          await new Promise<void>((resolve) => {
            wake = resolve;
            setTimeout(resolve, 100).unref();
          });
      }
      throw new Error("No status line before the deadline");
    };

    expect(await nextJsonLine()).toEqual({ watching: workspace });
    await writeFile(
      join(workspace, "src/add.js"),
      "export const add = (a, b) => b + a;\n",
    );
    const status = await nextJsonLine();
    expect(status).toMatchObject({ passed: expect.any(Number) });
    expect(status["rebuilt"]).toBeGreaterThanOrEqual(1);
    expect(status["passed"]).toBe(status["rebuilt"]);
    expect(status["remaining"]).toBe(0);
    expect(status["phase"]).toBe("complete");
    expect(typeof status["at"]).toBe("string");

    child.kill("SIGTERM");
    expect(await closed).toBe(0);
  },
  TEST_TIMEOUT_MS,
);
