import { randomUUID } from "node:crypto";
import { mkdir, open, lstat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "incur";
import type { Logger } from "pino";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { logCliCommand } from "../cliLogging.js";
import type { CliInstance } from "./types.js";
import { jsonOutputParts } from "./jsonOutput.js";

const cache = () =>
  join(
    process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
    "ia",
    "results",
  );
const maximum = 16 * 1024 * 1024;

// Store the caller-selected result before presentation filtering. Leave stdout unchanged.
export async function retainResult(value: unknown) {
  const directory = cache();
  const id = randomUUID(),
    path = join(directory, id + ".json");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory())
    throw new Error("Expected an ordinary IA results directory.");
  const file = await open(path, "wx", 0o600);
  let bytes = 0;
  try {
    let buffer = "";
    for (const part of jsonOutputParts(value, "json", false)) {
      bytes += Buffer.byteLength(part);
      if (bytes > maximum)
        throw new Error("Result exceeds the 16 MiB retention limit.");
      buffer += part;
      if (buffer.length >= 65536) {
        await file.writeFile(buffer);
        buffer = "";
      }
    }
    if (buffer) await file.writeFile(buffer);
    await file.close();
  } catch (cause) {
    await file.close();
    await unlink(path);
    throw cause;
  }
  process.stderr.write(
    JSON.stringify({ retained_result: { id, bytes } }) + "\n",
  );
}

export function registerRetainedResult(cli: CliInstance, logger: Logger) {
  cli.command("retained-result", {
    description:
      "Read a UTF-8 page from an explicitly retained CLI result by ID. Use --remove to delete that result.",
    args: z.object({ id: z.string().uuid() }),
    options: z.object({
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(4).max(1048576).default(16384),
      remove: z.boolean().default(false),
    }),
    run: ({ args, options }) =>
      logCliCommand(logger, "retained-result", async () => {
        const path = join(cache(), args.id + ".json");
        try {
          if (
            !(await lstat(cache())).isDirectory() ||
            !(await lstat(path)).isFile()
          )
            throw new Error("Invalid IA result file.");
          if (options.remove) {
            await unlink(path);
            return { id: args.id, removed: true };
          }
          const file = await open(path, "r");
          try {
            const { size } = await file.stat();
            if (size > maximum || options.offset >= size)
              throw new Error(
                "Result size or offset is outside the retained range.",
              );
            const data = Buffer.alloc(
              Math.min(options.limit, size - options.offset),
            );
            const { bytesRead } = await file.read(
              data,
              0,
              data.length,
              options.offset,
            );
            if (bytesRead !== data.length)
              throw new Error("Retained result changed while reading.");
            const final = options.offset + bytesRead === size;
            const decoder = new TextDecoder("utf8", {
              fatal: true,
              ignoreBOM: true,
            });
            const text = decoder.decode(data, { stream: !final });
            return {
              id: args.id,
              total_bytes: size,
              text,
              offset: options.offset,
              ...(final
                ? {}
                : { next_offset: options.offset + Buffer.byteLength(text) }),
            };
          } finally {
            await file.close();
          }
        } catch (cause) {
          throw new AnalysisInputError("retained-result", {
            cause,
            userMessage:
              cause instanceof Error
                ? cause.message
                : "Cannot read the selected result.",
          });
        }
      }),
  });
}
