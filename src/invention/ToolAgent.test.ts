import { realpath, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { askToolAgent } from "./ToolAgent.js";

const nodeAgent = (code: string, timeout_ms = 5000) => ({
  command: [process.execPath, "-e", code],
  timeout_ms,
});

afterEach(() => vi.unstubAllEnvs());

describe("askToolAgent", () => {
  it("passes JSON, the caller workspace and inherited provider configuration", async () => {
    const workspace = await createTestTempDirectory("ia-tool-agent-");
    vi.stubEnv("IA_TEST_AGENT_SETTING", "provider configured");
    const agent = nodeAgent(`
      const fs = require("node:fs");
      const data = JSON.parse(fs.readFileSync(0, "utf8"));
      console.error("agent progress");
      process.stdout.write(JSON.stringify({
        data, cwd: process.cwd(), config: process.env.IA_TEST_AGENT_SETTING
      }));
    `);
    const request = { context: "size ½", arguments: ["a", "$(literal)", ";"] };
    expect(await askToolAgent(agent, workspace, request)).toEqual({
      data: request,
      cwd: await realpath(workspace),
      config: "provider configured",
    });
  });

  it("rejects unserializable and oversized requests before starting a provider", async () => {
    const unavailable = {
      command: ["/nonexistent/ia-test-agent"],
      timeout_ms: 1000,
    };
    await expect(askToolAgent(unavailable, process.cwd(), 1n)).rejects.toThrow(
      "not JSON-serializable",
    );
    await expect(
      askToolAgent(unavailable, process.cwd(), "é".repeat(1024 * 512)),
    ).rejects.toThrow("UTF-8 bytes");
  });

  it("rejects multiple responses, malformed UTF-8 and nonzero exits", async () => {
    const invalid = [
      [
        `process.stdout.write('{"ok":true}\\n{"ok":false}\\n')`,
        "exactly one JSON",
      ],
      [`process.stdout.write(Buffer.from([34, 255, 34]))`, "not valid UTF-8"],
      [`console.log("null"); process.exitCode = 23`, "status 23"],
    ] as const;
    for (const [code, message] of invalid)
      await expect(
        askToolAgent(nodeAgent(code), process.cwd(), {}),
      ).rejects.toThrow(message);
  });

  it("enforces the output budget and timeout", async () => {
    const verbose = nodeAgent(`
      process.stdout.write(JSON.stringify("x".repeat(1024 * 1024)));
    `);
    await expect(
      askToolAgent(verbose, process.cwd(), {}),
    ).rejects.toMatchObject({
      reason: "output-limit",
    });
    const slow = nodeAgent(
      `setTimeout(() => process.stdout.write("null"), 5000)`,
      100,
    );
    await expect(askToolAgent(slow, process.cwd(), {})).rejects.toMatchObject({
      reason: "timeout",
    });
  });

  it("preserves cancellation reasons", async () => {
    const reason = new Error("test caller cancelled");
    const running = nodeAgent(`setInterval(() => {}, 1000)`);
    const controller = new AbortController();
    const pending = askToolAgent(running, process.cwd(), {}, controller.signal);
    controller.abort(reason);
    await expect(pending).rejects.toMatchObject({
      reason: "cancelled",
      cancellation: { reason },
    });
  });

  it.skipIf(process.platform === "win32")(
    "the Codex adapter sends a read-only prompt and returns only its final answer",
    async () => {
      const workspace = await createTestTempDirectory("ia-codex-adapter-");
      await writeFile(
        join(workspace, "codex"),
        `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const request = fs.readFileSync(0, "utf8").split("\\n\\n").at(-1);
const answer = {
  received: JSON.parse(request),
  sandbox: flag("--sandbox"),
  model: flag("--model"),
  ephemeral: args.includes("--ephemeral")
};
console.log("CLI progress");
fs.writeFileSync(flag("--output-last-message"), JSON.stringify(answer));
`,
        { mode: 0o700 },
      );
      vi.stubEnv("PATH", [workspace, process.env.PATH].join(delimiter));
      const adapter = fileURLToPath(
        new URL("../../examples/tool-agent-codex.mjs", import.meta.url),
      );
      const task = { task: "implement", context: { name: "echo" } };
      const answer = await askToolAgent(
        { command: [process.execPath, adapter], timeout_ms: 5000 },
        workspace,
        task,
      );
      expect(answer).toEqual({
        received: task,
        sandbox: "read-only",
        model: "gpt-6.2-sol",
        ephemeral: true,
      });
    },
  );
});
