import { randomUUID } from "node:crypto";

import { safeParseJson } from "../domain/safeJson.js";
import { runOwnedCommand } from "../process/OwnedCommand.js";

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

type ToolAgent = { command: string[]; timeout_ms: number };

function serializeRequest(request: unknown): Buffer {
  let json: string | undefined;
  try {
    json = JSON.stringify(request);
  } catch (cause) {
    throw new Error("Tool agent request is not JSON-serializable.", { cause });
  }
  if (json === undefined)
    throw new Error("Tool agent request is not JSON-serializable.");
  if (Buffer.byteLength(json, "utf8") > MAX_REQUEST_BYTES)
    throw new Error(
      `Tool agent request exceeds ${MAX_REQUEST_BYTES} UTF-8 bytes.`,
    );
  return Buffer.from(json, "utf8");
}

/** Ask an explicitly configured agent. IA supervises the command and its JSON protocol. */
export async function askToolAgent(
  agent: ToolAgent,
  workspace: string,
  request: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const [command, ...arguments_] = agent.command;
  if (command === undefined || command.trim() === "")
    throw new Error("Tool agent command must name an executable.");
  if (
    !Number.isInteger(agent.timeout_ms) ||
    agent.timeout_ms <= 0 ||
    agent.timeout_ms > MAX_TIMEOUT_MS
  )
    throw new Error(
      `Tool agent timeout must be between 1 and ${MAX_TIMEOUT_MS} ms.`,
    );

  const result = await runOwnedCommand(
    {
      command,
      arguments: arguments_,
      cwd: workspace,
      runId: randomUUID(),
      expectedCommand: null,
      sweepTokenOwnedProcesses: true,
    },
    {
      stdin: { bytes: serializeRequest(request) },
      timeoutMs: agent.timeout_ms,
      diagnosticBytes: {
        stdout: MAX_RESPONSE_BYTES,
        stderr: MAX_RESPONSE_BYTES,
      },
      acceptNonZeroExit: true,
    },
    { signal },
  );
  if (result.exitCode !== 0)
    throw new Error(`Tool agent exited with status ${result.exitCode}.`);
  if (result.diagnosticTruncated || result.outputIncomplete)
    throw new Error("Tool agent output was incomplete.");
  if (result.stdout.invalidUtf8)
    throw new Error("Tool agent stdout is not valid UTF-8.");
  const parsed = safeParseJson(result.stdout.text);
  if (!parsed.ok)
    throw new Error("Tool agent stdout must contain exactly one JSON value.");
  return parsed.value;
}
