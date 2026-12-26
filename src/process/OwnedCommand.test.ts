import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { runOwnedCommand } from "./OwnedCommand.js";

describe("owned command stdin", () => {
  it.each([
    { stdin: "closed-pipe" as const, expected: "" },
    {
      stdin: { bytes: Uint8Array.of(0x00, 0xc3, 0xff, 0x01) },
      expected: "00c3ff01",
    },
  ])(
    "sends $stdin then observes EOF before completing",
    async ({ stdin, expected }) => {
      const result = await runOwnedCommand(
        {
          command: process.execPath,
          arguments: [
            "-e",
            "process.stdout.write(require('node:fs').readFileSync(0).toString('hex'))",
          ],
          runId: randomUUID(),
        },
        { stdin, timeoutMs: 5_000, diagnosticBytes: 1024 },
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout.text).toBe(expected);
    },
  );
});
