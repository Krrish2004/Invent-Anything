import { createHash } from "node:crypto";
import { constants, linkSync, renameSync } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
  type FileHandle,
} from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, relative, sep } from "node:path";
import { z } from "zod";
import { digestCanonicalValue } from "../../domain/canonicalDigest.js";
import type { Coordinator, Registration } from "./Coordinator.js";
import { checkGrant } from "./Policy.js";

const manifestName = "manifest.json";
const artifactName = "adapter.safetensors";
const maxManifest = 16 * 1024;
const maxHeader = 64 * 1024;
const maxArtifact = 256 * 1024 ** 2;
const magic = Buffer.from("IA-ADAPTER-1\n");
const prefixLength = magic.length + 4;
const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
const uuid = z.uuid().regex(/^[a-f0-9-]{36}$/u);
const manifestSchema = z.strictObject({
  version: z.literal(1),
  recipe: z.literal("qwen35-4b-bf16-r16-a32-v1"),
  base: sha256,
  tool: uuid,
  compat: sha256,
  parent: sha256.nullable(),
  instruction: z
    .string()
    .refine((value) => value.trim() !== "" && Buffer.byteLength(value) <= 8192),
  adapter_sha256: sha256,
});
const bundleFields = {
  version: z.literal(1),
  release: sha256,
  manifest: z.base64().max(Math.ceil(maxManifest / 3) * 4),
};
const headerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...bundleFields, kind: z.literal("zero") }),
  z.strictObject({
    ...bundleFields,
    kind: z.literal("learned"),
    lineage_sha256: sha256,
  }),
]);
type Header = z.output<typeof headerSchema>;

const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");
const missing = (cause: unknown) =>
  (cause as NodeJS.ErrnoException).code === "ENOENT";

function decodeObject(data: Buffer): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error("Expected a bundle metadata object.");
  // Both writers use sorted keys. Requiring that encoding also rejects duplicate keys.
  if (canonical(parsed) !== text)
    throw new Error("Invalid canonical adapter metadata.");
  return parsed;
}

const canonical = (data: object) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(data).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    ),
  );

async function directory(path: string): Promise<void> {
  const info = await lstat(path);
  if (
    !isAbsolute(path) ||
    !info.isDirectory() ||
    (await realpath(path)) !== path
  )
    throw new Error("Use a canonical existing directory.");
}

async function localFile<T>(
  path: string,
  limit: number,
  read: (file: FileHandle, size: number) => Promise<T>,
): Promise<T> {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 1 || info.size > limit)
      throw new Error("Expected a bounded regular adapter file.");
    return await read(handle, info.size);
  } finally {
    await handle.close();
  }
}

async function bytes(
  file: FileHandle,
  size: number,
  offset: number,
): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  let read = 0;
  while (read < size) {
    const result = await file.read(buffer, read, size - read, offset + read);
    if (result.bytesRead === 0)
      throw new Error("Adapter file was truncated while reading.");
    read += result.bytesRead;
  }
  return buffer;
}

interface Artifact {
  file: FileHandle;
  offset: number;
  size: number;
}

async function verifiedCopy(
  source: Artifact,
  expected: string,
  target?: FileHandle,
): Promise<void> {
  if (source.size < 1 || source.size > maxArtifact)
    throw new Error("Adapter weights exceed the supported size.");
  const hash = createHash("sha256");
  for (let position = 0; position < source.size; position += 1024 * 1024) {
    const chunk = await bytes(
      source.file,
      Math.min(1024 * 1024, source.size - position),
      source.offset + position,
    );
    hash.update(chunk);
    if (target !== undefined) await target.writeFile(chunk);
  }
  if (
    (await source.file.stat()).size !== source.offset + source.size ||
    hash.digest("hex") !== expected
  )
    throw new Error("Adapter weights digest mismatch.");
}

async function syncDirectory(path: string): Promise<void> {
  const parent = await open(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    await parent.sync();
  } finally {
    await parent.close();
  }
}

function manifest(data: Buffer, release: string, tool: string, compat: string) {
  if (data.length > maxManifest || digest(data) !== release)
    throw new Error("Adapter manifest digest mismatch.");
  const parsed = manifestSchema.parse(decodeObject(data));
  if (parsed.tool !== tool || parsed.compat !== compat)
    throw new Error("Adapter manifest does not match the owned registration.");
  return parsed;
}

function owned(owner: Coordinator, id: string): Registration {
  uuid.parse(id);
  const registration = owner.registration(id);
  checkGrant(registration.grant);
  return registration;
}

function current(
  owner: Coordinator,
  id: string,
  initial: Registration,
  release: string,
): void {
  const actual = owned(owner, id);
  if (
    actual.epoch !== initial.epoch ||
    actual.compat !== initial.compat ||
    !owner.learning.isUsable(id, release)
  )
    throw new Error("Adapter authority or release availability changed.");
}

function authorizeLearned(
  registration: Registration,
  destination?: string,
): void {
  const permissions = registration.grant.permissions;
  if (!permissions.includes("derived") || !permissions.includes("distribution"))
    throw new Error(
      "An active derived-use and distribution grant is required for learned adapters.",
    );
  if (
    destination !== undefined &&
    !registration.grant.distribution_destinations?.includes(destination)
  )
    throw new Error(
      "The learned-adapter grant does not authorize this destination.",
    );
}

function provenance(owner: Coordinator, id: string, release: string) {
  if (!owner.learning.isUsable(id, release))
    throw new Error(
      "The adapter release has no usable authorized local lineage.",
    );
  const local = owner.learning.provenance(id, release);
  return {
    parent: local.parent,
    membership: digestCanonicalValue({
      version: 1,
      id,
      release,
      trained: local.assignments.toSorted(),
      replay: local.replayAssignments.toSorted(),
      instructions: local.gepaAssignments.toSorted(),
    }),
  };
}

async function inventory(path: string): Promise<void> {
  await directory(path);
  const entries = (await readdir(path)).sort();
  if (
    entries.length !== 2 ||
    entries[0] !== artifactName ||
    entries[1] !== manifestName
  )
    throw new Error(
      "Adapter release contents do not match the immutable inventory.",
    );
}

async function readManifest(path: string): Promise<Buffer> {
  await inventory(path);
  return localFile(join(path, manifestName), maxManifest, (file, size) =>
    bytes(file, size, 0),
  );
}

interface ExportTarget {
  owner: Coordinator;
  id: string;
  destination: string;
  registration: Registration;
}

async function publishBundle(
  target: ExportTarget,
  source: string,
  header: Header,
  artifactDigest: string,
) {
  const { destination, owner, id, registration } = target;
  const parent = dirname(destination);
  await directory(parent);
  if (!isAbsolute(destination) || normalize(destination) !== destination)
    throw new Error("Use a canonical adapter bundle file destination.");
  const staging = await mkdtemp(join(parent, ".ia-adapter-"));
  const staged = join(staging, "bundle");
  try {
    const file = await open(staged, "wx", 0o600);
    try {
      const data = Buffer.from(canonical(header));
      const prefix = Buffer.alloc(prefixLength);
      magic.copy(prefix);
      prefix.writeUInt32BE(data.length, magic.length);
      await file.writeFile(prefix);
      await file.writeFile(data);
      await localFile(
        join(source, artifactName),
        maxArtifact,
        (artifact, size) =>
          verifiedCopy(
            { file: artifact, offset: 0, size },
            artifactDigest,
            file,
          ),
      );
      await file.sync();
    } finally {
      await file.close();
    }
    // A hard link publishes the completed file without replacing another file or a symlink.
    owner.atomic(() => {
      current(owner, id, registration, header.release);
      linkSync(staged, destination);
    });
    await syncDirectory(parent);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

// oxlint-disable-next-line max-params -- The admin service supplies a destination and an explicit disclosure choice.
export async function exportBundle(
  owner: Coordinator,
  root: string,
  id: string,
  destination: string,
  learned: boolean,
): Promise<Record<string, unknown>> {
  await directory(root);
  if (!isAbsolute(destination) || normalize(destination) !== destination)
    throw new Error("Use a canonical adapter bundle file destination.");
  const withinRoot = relative(root, destination);
  if (
    withinRoot === "" ||
    (!isAbsolute(withinRoot) &&
      withinRoot !== ".." &&
      !withinRoot.startsWith(`..${sep}`))
  )
    throw new Error("Export the bundle outside the private adapter store.");
  const registration = owned(owner, id);
  const release = learned
    ? owner.learning.status(id).release
    : registration.zero;
  const lineage = provenance(owner, id, release);
  if (learned) {
    authorizeLearned(registration, destination);
    if (lineage.parent === null)
      throw new Error("There is no installed learned adapter to export.");
  } else if (lineage.parent !== null)
    throw new Error("The provisioned zero adapter has an invalid lineage.");
  const source = join(root, id, sha256.parse(release));
  const data = await readManifest(source);
  const parsed = manifest(data, release, id, registration.compat);
  if (parsed.parent !== lineage.parent)
    throw new Error("Adapter manifest parent does not match local provenance.");
  const base = {
    version: 1 as const,
    release,
    manifest: data.toString("base64"),
  };
  const header: Header = learned
    ? { ...base, kind: "learned", lineage_sha256: lineage.membership }
    : { ...base, kind: "zero" };
  await publishBundle(
    { owner, id, destination, registration },
    source,
    header,
    parsed.adapter_sha256,
  );
  return { release, kind: header.kind, destination };
}

async function parseBundle(file: FileHandle, size: number) {
  if (size <= prefixLength) throw new Error("Incomplete adapter bundle.");
  const prefix = await bytes(file, prefixLength, 0);
  if (!prefix.subarray(0, magic.length).equals(magic))
    throw new Error("Unsupported adapter bundle format.");
  const headerSize = prefix.readUInt32BE(magic.length);
  const offset = prefixLength + headerSize;
  if (headerSize < 1 || headerSize > maxHeader || offset >= size)
    throw new Error("Invalid adapter bundle header size.");
  const header = headerSchema.parse(
    decodeObject(await bytes(file, headerSize, prefixLength)),
  );
  return { header, artifact: { file, offset, size: size - offset } };
}

async function existingRelease(
  path: string,
  expected: Buffer,
  artifactDigest: string,
): Promise<boolean> {
  try {
    await lstat(path);
  } catch (cause) {
    if (missing(cause)) return false;
    throw cause;
  }
  if (!(await readManifest(path)).equals(expected))
    throw new Error("Existing immutable adapter manifest differs.");
  await localFile(join(path, artifactName), maxArtifact, (file, size) =>
    verifiedCopy({ file, offset: 0, size }, artifactDigest),
  );
  return true;
}

async function stageRelease(
  destination: string,
  contents: { manifest: Buffer; artifact: Artifact; artifactDigest: string },
  check: () => void,
): Promise<boolean> {
  const { manifest: data, artifact, artifactDigest } = contents;
  if (await existingRelease(destination, data, artifactDigest)) {
    await verifiedCopy(artifact, artifactDigest);
    check();
    return false;
  }
  const parent = dirname(destination);
  const stage = await mkdtemp(join(parent, ".ia-adapter-"));
  try {
    const weights = await open(join(stage, artifactName), "wx", 0o600);
    try {
      await verifiedCopy(artifact, artifactDigest, weights);
      await weights.sync();
    } finally {
      await weights.close();
    }
    const metadata = await open(join(stage, manifestName), "wx", 0o600);
    try {
      await metadata.writeFile(data);
      await metadata.sync();
    } finally {
      await metadata.close();
    }
    await syncDirectory(stage);
    check();
    try {
      renameSync(stage, destination);
    } catch (cause) {
      if (!(await existingRelease(destination, data, artifactDigest)))
        throw cause;
      return false;
    }
    await syncDirectory(parent);
    return true;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function importBundle(
  owner: Coordinator,
  root: string,
  id: string,
  source: string,
): Promise<Record<string, unknown>> {
  const registration = owned(owner, id);
  if (!isAbsolute(source) || normalize(source) !== source)
    throw new Error("Use a canonical adapter bundle file path.");
  await directory(dirname(source));
  return localFile(
    source,
    maxArtifact + maxHeader + prefixLength,
    async (file, size) => {
      const { header, artifact } = await parseBundle(file, size);
      const data = Buffer.from(header.manifest, "base64");
      const parsed = manifest(data, header.release, id, registration.compat);
      const lineage = provenance(owner, id, header.release);
      if (parsed.parent !== lineage.parent)
        throw new Error(
          "Adapter manifest parent does not match local provenance.",
        );
      if (header.kind === "learned") {
        authorizeLearned(registration);
        if (
          lineage.parent === null ||
          header.lineage_sha256 !== lineage.membership
        )
          throw new Error(
            "Learned adapter provenance does not match the authenticated local lineage.",
          );
      } else if (
        header.release !== registration.zero ||
        lineage.parent !== null
      )
        throw new Error(
          "The zero adapter does not match the original provisioned release.",
        );
      await directory(root);
      const parent = join(root, id);
      try {
        await mkdir(parent, { mode: 0o700 });
        await syncDirectory(root);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
      }
      await directory(parent);
      const restored = await stageRelease(
        join(parent, header.release),
        { manifest: data, artifact, artifactDigest: parsed.adapter_sha256 },
        () => current(owner, id, registration, header.release),
      );
      return {
        release: header.release,
        kind: header.kind,
        restored,
        training_credit: 0,
      };
    },
  );
}
