import type { ToolBenchmarkReport } from "../domain/invention/toolBenchmark.js";
export type Qualification = (candidate: {
  path: string;
  language: ToolRecord["language"];
}) => Promise<ToolBenchmarkReport>;
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  toolIdSchema,
  toolInputSchema,
  toolRecordSchema,
  toolSpecSchema,
  type ToolRecord,
  type ToolSpec,
} from "../domain/invention/toolCreator.js";
import { compileRust, executeTool } from "./ToolRuntime.js";

const ENTRY_PREFIX = "tool-";
const PUBLISHED = "installed";
const RECORD = "record.json";
const PRIVATE_DIRECTORY = { mode: 0o700 };
const PRIVATE_FILE = { mode: 0o600, flag: "wx" } as const;

const hasCode = (cause: unknown, code: string): boolean =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  cause.code === code;

const digestOf = (source: Uint8Array): string =>
  createHash("sha256").update(source).digest("hex");

const sourceName = (language: ToolRecord["language"]): string =>
  language === "rust" ? "tool.rs" : "tool.mjs";

const artifactName = (language: ToolRecord["language"]): string => {
  if (language === "javascript") return sourceName(language);
  return process.platform === "win32" ? "tool.exe" : "tool";
};

async function measureFile(path: string, limit: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const info = await lstat(path);
  if (!info.isFile())
    throw new Error(`Expected a regular tool file at ${path}.`);
  if (info.size > limit)
    throw new Error(`Tool file exceeds the ${limit}-byte limit at ${path}.`);
  const hash = createHash("sha256");
  const stream = createReadStream(path, {
    ...(signal === undefined ? {} : { signal }),
    // Read at most one byte beyond the budget even if the file grew.
    end: limit,
  });
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > limit)
      throw new Error(`Tool file exceeds the ${limit}-byte limit at ${path}.`);
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest("hex") };
}

async function runBounded(
  artifact: string,
  spec: Pick<ToolRecord, "id" | "language" | "max_ms">,
  input: string,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(spec.max_ms);
  const combined =
    signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
  let result;
  try {
    combined.throwIfAborted();
    result = await executeTool(artifact, spec.language, input, combined);
  } catch (cause) {
    signal?.throwIfAborted();
    if (!timeout.aborted) throw cause;
    throw new Error(`Tool ${spec.id} exceeded its ${spec.max_ms} ms limit.`, {
      cause,
    });
  }
  signal?.throwIfAborted();
  if (timeout.aborted || result.elapsed_ms > spec.max_ms)
    throw new Error(`Tool ${spec.id} exceeded its ${spec.max_ms} ms limit.`);
  return result;
}

async function acceptCases(
  artifact: string,
  spec: ToolSpec,
  signal?: AbortSignal,
): Promise<number> {
  let worst = 0;
  for (const [index, test] of spec.cases.entries()) {
    const result = await runBounded(artifact, spec, test.input, signal);
    if (!isDeepStrictEqual(result.output, test.expected))
      throw new Error(`Tool ${spec.id} failed acceptance case ${index + 1}.`);
    worst = Math.max(worst, result.elapsed_ms);
  }
  return worst;
}

const readRecord = async (
  published: string,
  id: string,
): Promise<ToolRecord | undefined> => {
  try {
    const directory = await lstat(published);
    if (!directory.isDirectory())
      throw new Error(`Installed tool ${id} must be a regular directory.`);
  } catch (cause) {
    if (hasCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
  const path = join(published, RECORD);
  if (!(await lstat(path)).isFile())
    throw new Error(`Installed tool ${id} must have a regular record file.`);
  const record = toolRecordSchema.parse(
    JSON.parse(await readFile(path, "utf8")),
  );
  if (record.id !== id)
    throw new Error(`Installed tool record does not match ID ${id}.`);
  return record;
};

async function stageTool(
  stage: string,
  spec: ToolSpec,
  source: Uint8Array,
  signal?: AbortSignal,
  qualify?: Qualification,
): Promise<ToolRecord> {
  signal?.throwIfAborted();
  const sourcePath = join(stage, sourceName(spec.language));
  await writeFile(sourcePath, source, PRIVATE_FILE);
  const artifact = join(stage, artifactName(spec.language));
  if (spec.language === "rust") await compileRust(sourcePath, artifact, signal);
  const identity = await measureFile(artifact, spec.max_bytes, signal);

  const worstMs = await acceptCases(artifact, spec, signal);
  const benchmark = await qualify?.({
    path: artifact,
    language: spec.language,
  });
  if (benchmark && benchmark.candidate_sha256 !== identity.sha256)
    throw new Error("Benchmark measured a different artifact.");
  const acceptedArtifact = await measureFile(artifact, spec.max_bytes, signal);
  if (!isDeepStrictEqual(acceptedArtifact, identity))
    throw new Error(`Tool ${spec.id} artifact changed during acceptance.`);
  if (spec.language === "rust") {
    const acceptedSource = await measureFile(
      sourcePath,
      source.byteLength,
      signal,
    );
    if (acceptedSource.sha256 !== spec.source_sha256)
      throw new Error(`Tool ${spec.id} source changed during acceptance.`);
  }
  const entries = await readdir(stage);
  if (
    entries.some(
      (entry) =>
        entry !== sourceName(spec.language) &&
        entry !== artifactName(spec.language),
    )
  )
    throw new Error(
      `Tool ${spec.id} created unexpected files during acceptance.`,
    );

  const { cases, ...metadata } = spec;
  const record = toolRecordSchema.parse({
    ...metadata,
    artifact_sha256: identity.sha256,
    artifact_bytes: identity.bytes,
    case_count: cases.length,
    worst_ms: worstMs,
    ...(benchmark ? { benchmark } : {}),
  });
  await writeFile(
    join(stage, RECORD),
    `${JSON.stringify(record)}\n`,
    PRIVATE_FILE,
  );
  return record;
}

async function publish(
  stage: string,
  reservation: string,
  id: string,
  signal?: AbortSignal,
) {
  try {
    await mkdir(reservation, PRIVATE_DIRECTORY);
  } catch (cause) {
    if (!hasCode(cause, "EEXIST")) throw cause;
    throw new Error(`Tool ID ${id} is already in use.`, { cause });
  }
  try {
    signal?.throwIfAborted();
    // The reserved ID directory is owned by this call. Its installed child
    // is visible to readers only after the whole accepted stage moves into it.
    await rename(stage, join(reservation, PUBLISHED));
  } catch (cause) {
    try {
      await rmdir(reservation);
    } catch (cleanup) {
      throw new AggregateError(
        [cause, cleanup],
        `Could not publish or release tool ID ${id}.`,
      );
    }
    throw cause;
  }
}

/** Local registry of successfully accepted tools. */
export class ToolRegistry {
  readonly #root: string;

  constructor(
    root = process.env.IA_TOOL_HOME ??
      join(homedir(), ".local", "share", "ia", "tools"),
  ) {
    this.#root = resolve(root);
  }

  async list(problems?: string[]): Promise<ToolRecord[]> {
    let entries;
    try {
      entries = await readdir(this.#root, { withFileTypes: true });
    } catch (cause) {
      if (hasCode(cause, "ENOENT")) return [];
      if (problems) {
        problems.push("Cannot read the IA tool registry.");
        return [];
      }
      throw cause;
    }
    const records: ToolRecord[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(ENTRY_PREFIX))
        continue;
      const id = toolIdSchema.safeParse(entry.name.slice(ENTRY_PREFIX.length));
      if (!id.success) continue;
      try {
        const record = await readRecord(
          join(this.#root, entry.name, PUBLISHED),
          id.data,
        );
        if (record !== undefined) records.push(record);
      } catch (cause) {
        if (!problems) throw cause;
        problems.push(
          "Cannot load ia_" + id.data + ". Check its registry record.",
        );
      }
    }
    return records.sort((left, right) => left.id.localeCompare(right.id));
  }

  async install(
    spec: ToolSpec,
    source: Uint8Array,
    signal?: AbortSignal,
    qualify?: Qualification,
  ): Promise<ToolRecord> {
    const validated = toolSpecSchema.parse(spec);
    const bytes = Buffer.from(source);
    if (digestOf(bytes) !== validated.source_sha256)
      throw new Error(
        `Tool ${validated.id} source SHA-256 does not match the approved digest.`,
      );
    signal?.throwIfAborted();
    await mkdir(this.#root, { ...PRIVATE_DIRECTORY, recursive: true });
    const reservation = join(this.#root, `${ENTRY_PREFIX}${validated.id}`);
    try {
      await lstat(reservation);
      throw new Error(`Tool ID ${validated.id} is already in use.`);
    } catch (cause) {
      if (!hasCode(cause, "ENOENT")) throw cause;
    }
    const stage = await mkdtemp(join(this.#root, ".staging-"));
    try {
      const record = await stageTool(stage, validated, bytes, signal, qualify);
      signal?.throwIfAborted();
      await publish(stage, reservation, validated.id, signal);
      return record;
    } catch (cause) {
      try {
        await rm(stage, { recursive: true, force: true });
      } catch (cleanup) {
        throw new AggregateError(
          [cause, cleanup],
          `Could not install or clean up tool ${validated.id}.`,
        );
      }
      throw cause;
    }
  }

  async run(
    id: string,
    input: string,
    signal?: AbortSignal,
  ): Promise<{ output: unknown; elapsed_ms: number }> {
    const validatedInput = toolInputSchema.parse(input);
    const { artifact, record } = await this.admit(id, signal);
    return runBounded(artifact, record, validatedInput, signal);
  }

  /** Admission for both prerequisites and execution checks the same artifact. */
  async admit(id: string, signal?: AbortSignal) {
    const parsedId = toolIdSchema.parse(id);
    signal?.throwIfAborted();
    const directory = join(this.#root, `${ENTRY_PREFIX}${parsedId}`);
    try {
      if (!(await lstat(directory)).isDirectory())
        throw new Error(
          `Tool ${parsedId} must be installed in a regular directory.`,
        );
    } catch (cause) {
      if (!hasCode(cause, "ENOENT")) throw cause;
      throw new Error(`Tool ${parsedId} is not installed.`, { cause });
    }
    const published = join(directory, PUBLISHED);
    const record = await readRecord(published, parsedId);
    if (record === undefined)
      throw new Error(`Tool ${parsedId} is not installed.`);
    const artifact = join(published, artifactName(record.language));
    const measured = await measureFile(artifact, record.max_bytes, signal);
    if (
      measured.bytes !== record.artifact_bytes ||
      measured.sha256 !== record.artifact_sha256
    )
      throw new Error(
        `Tool ${parsedId} artifact does not match its approved SHA-256 and size.`,
      );
    return { artifact, record };
  }
}
