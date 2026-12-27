import { connect } from "node:net";
import { isAbsolute } from "node:path";
import { lstatSync, readFileSync } from "node:fs";
import { z } from "zod";
import { randomUUID } from "node:crypto";

const connection = z.strictObject({
  socket: z.string().refine(isAbsolute),
  secret: z.string().regex(/^[0-9a-f]{64}$/),
});
const reply = z.object({
  id: z.string(),
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.string().optional(),
});
export const frameLimit = 16 * 1024 * 1024;
export const specialistEnabled = () =>
  Boolean(process.env.IA_SPECIALIST_SESSION_FILE);

function credentials(file: string | undefined) {
  if (!file || !isAbsolute(file))
    throw new Error("Specialist features require a trusted connector session.");
  const info = lstatSync(file);
  if (
    !info.isFile() ||
    info.size > 16384 ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0
  )
    throw new Error("Expected an owner-only connector file.");
  const parsed = connection.parse(JSON.parse(readFileSync(file, "utf8")));
  const endpoint = lstatSync(parsed.socket);
  if (
    !endpoint.isSocket() ||
    endpoint.uid !== process.getuid?.() ||
    (endpoint.mode & 0o077) !== 0
  )
    throw new Error("Inactive specialist coordinator.");
  return parsed;
}

export async function requestCoordinator(
  file: string | undefined,
  name: string,
  input: unknown,
  signal: AbortSignal,
) {
  const { socket, secret } = credentials(file);
  const id = randomUUID();
  const message =
    JSON.stringify({
      version: 1,
      id,
      secret,
      name,
      input,
      families: process.env.IA_MCP_TOOL_FAMILIES,
    }) + "\n";
  if (Buffer.byteLength(message) > frameLimit)
    throw new Error("Specialist request exceeds frame limit.");
  signal.throwIfAborted();
  const stream = connect(socket);
  const deadline = AbortSignal.any([
    signal,
    AbortSignal.timeout(name === "admin" ? 1_860_000 : 150000),
  ]);
  const abort = () =>
    stream.destroy(
      new Error(
        "Specialist request interrupted. Query status before retrying.",
      ),
    );
  deadline.addEventListener("abort", abort, { once: true });
  try {
    stream.setEncoding("utf8");
    stream.write(message);
    let data = "";
    for await (const chunk of stream) {
      data += String(chunk);
      if (Buffer.byteLength(data) > frameLimit)
        throw new Error("Specialist response exceeds frame limit.");
      if (data.endsWith("\n")) break;
    }
    if (!data.endsWith("\n"))
      throw new Error(
        "Specialist coordinator disconnected. Inspect task status.",
      );
    const response = reply.parse(JSON.parse(data));
    if (response.id !== id) throw new Error("Mismatched specialist request.");
    if (response.error || !response.result)
      throw new Error(response.error ?? "Invalid specialist reply.");
    return response.result;
  } finally {
    deadline.removeEventListener("abort", abort);
    stream.destroy();
  }
}

export const callSpecialist = (
  name: string,
  input: Record<string, unknown>,
  signal: AbortSignal,
) =>
  requestCoordinator(
    process.env.IA_SPECIALIST_SESSION_FILE,
    name,
    input,
    signal,
  );
