import {
  toolCreatorInputSchema,
  toolInputSchema,
} from "../../domain/invention/toolCreator.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { digestCanonicalValue as digest } from "../../domain/canonicalDigest.js";
import { ToolRegistry } from "../ToolRegistry.js";
import { PRODUCT_IDENTITY } from "../../identity.js";
import { INVENTION_TOOL_CONTRACTS } from "../../contracts/invention/inventionToolContracts.js";
import { engineeringOperations } from "../../application/EngineeringOperations.js";
import { GUIDED_WORKFLOWS_TOOL_CONTRACT } from "../../contracts/guidedWorkflowToolContract.js";
import {
  TORRENT_DOWNLOAD_TOOL,
  TORRENT_FIND_TOOL,
} from "../../application/TorrentToolCalls.js";

export const pathSchema = z.string().min(1).max(4096).refine(isAbsolute);
export const hex = z.string().regex(/^[a-f0-9]{64}$/);
export const toolId = z.string().regex(/^[a-z][a-z0-9_.-]{0,127}$/);
export const runtimeSchema = z.strictObject({
  enabled: z.literal(true),
  agent_python: pathSchema,
  model_python: pathSchema,
  base: pathSchema,
  key_file: pathSchema,
});
export type RuntimeConfig = z.infer<typeof runtimeSchema>;
export const permission = z.enum([
  "operate",
  "shadow",
  "capture",
  "train",
  "replay",
  "derived",
  "local_execution",
  "gepa",
  "disclose",
  "distribution",
  "images",
]);
export const grantSchema = z.strictObject({
  distribution_destinations: z.array(pathSchema).max(64).optional(),
  id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
  name: toolId,
  scope: z.array(pathSchema).min(1).max(64),
  kind: z.enum(["builtin", "generated", "external"]),
  revision: hex,
  operations: z.array(toolId).min(1).max(64),
  permissions: z.array(permission).max(11),
  data: z.enum(["none", "declared_fields"]).default("none"),
  effect: z.enum(["read", "mediated", "opaque"]).default("opaque"),
  expires_at: z.int().positive(),
  threshold: z.int().positive().default(100),
});
export type Grant = z.output<typeof grantSchema>;
export const sessionSchema = z.strictObject({
  connector: z.enum(["codex", "claude-code"]),
  conversation: z.string().min(1).max(256),
  registration: z
    .uuid()
    .refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
  workspace: pathSchema,
  expires_at: z.int().positive(),
  capabilities: z.strictObject({
    bound_session: z.literal(true),
    teacher_events: z.literal(true),
    review: z.literal(true),
    continuation: z.literal(true),
    takeover: z.literal(true),
  }),
});
export type HostSession = z.output<typeof sessionSchema>;
export const adminSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("describe"),
    kind: grantSchema.shape.kind,
    name: toolId,
    external_digest: hex.optional(),
  }),
  z.strictObject({ action: z.literal("enroll"), grant: grantSchema }),
  z.strictObject({ action: z.literal("connect"), session: sessionSchema }),
  z.strictObject({
    action: z.literal("status"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
  }),
  z.strictObject({
    action: z.literal("threshold"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    value: z.int().positive(),
  }),
  z.strictObject({
    action: z.literal("rollback"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    release: hex,
  }),
  z.strictObject({
    action: z.literal("resume"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
  }),
  z.strictObject({
    action: z.literal("revoke"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    assignment: z.string().min(1).max(160).optional(),
  }),
  z.strictObject({
    action: z.literal("gepa"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
  }),
  z.strictObject({
    action: z.literal("compare"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    job: z.string().min(1),
    evaluation: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    action: z.literal("approve"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    job: z.string().min(1),
    recommendation: hex.nullable(),
  }),
  z.strictObject({
    action: z.literal("import"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    source: pathSchema,
  }),
  z.strictObject({
    action: z.literal("export"),
    id: z.uuid().refine((v) => v === v.toLowerCase(), "Use lowercase UUIDs."),
    destination: pathSchema,
    learned: z.boolean().default(false),
  }),
]);
export type Admin = z.output<typeof adminSchema>;

export function privateFile(path: string) {
  if (!isAbsolute(path)) throw new Error("Expected absolute path.");
  const info = lstatSync(path);
  if (
    !info.isFile() ||
    info.uid !== process.getuid?.() ||
    (info.mode & 0o077) !== 0 ||
    info.size > 1024 * 1024
  )
    throw new Error(
      "Require a private owner-only regular file of at most 1 MiB.",
    );
  return readFileSync(path);
}
export function scopeIdentity(path: string) {
  const root = realpathSync(path);
  const stat = statSync(root, { bigint: true });
  if (!stat.isDirectory() || root !== path)
    throw new Error("Use a canonical existing workspace directory.");
  return digest([root, String(stat.dev), String(stat.ino)]);
}
export function privateCodec(key: Buffer) {
  if (key.length !== 32)
    throw new Error(
      "Expected exactly 32 key bytes from an operator-managed key file.",
    );
  return {
    seal: (v: unknown) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([
        cipher.update(JSON.stringify(v), "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    open: (s: string): unknown => {
      const data = Buffer.from(s, "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        data.subarray(0, 12),
      );
      decipher.setAuthTag(data.subarray(12, 28));
      return JSON.parse(
        Buffer.concat([
          decipher.update(data.subarray(28)),
          decipher.final(),
        ]).toString("utf8"),
      );
    },
  };
}

const builtinContracts = [
  ...INVENTION_TOOL_CONTRACTS,
  ...engineeringOperations.filter((op) => !op.name.startsWith("specialist_")),
  GUIDED_WORKFLOWS_TOOL_CONTRACT,
  TORRENT_DOWNLOAD_TOOL,
  TORRENT_FIND_TOOL,
  { name: "tool_creator", inputSchema: toolCreatorInputSchema },
];
const builtins = new Map<string, z.ZodType>(
  builtinContracts.map((x) => [x.name, x.inputSchema]),
);
export function checkArguments(
  grant: Grant,
  args: Record<string, unknown>,
  workspace: string,
) {
  if (grant.kind === "external") return;
  if (grant.kind === "generated") {
    z.strictObject({ input: toolInputSchema, apply: z.literal(true) }).parse(
      args,
    );
    return;
  }
  const schema = builtins.get(grant.name);
  if (!schema?.safeParse(args).success)
    throw new Error("Invalid input for the registered IA tool.");
  if (args.workspace !== undefined && args.workspace !== workspace)
    throw new Error("Operation targets an unauthorized workspace.");
  if (grant.name === "tool_creator" && args.action === "run")
    throw new Error("Assign the generated tool's registration for run.");
}

export async function revision(
  kind: Grant["kind"],
  name: string,
  external?: string,
) {
  if (kind === "external") {
    if (
      builtins.has(name) ||
      name.startsWith("ia_") ||
      name.startsWith("specialist_")
    )
      throw new Error("Use a distinct external host operation name.");
    return hex.parse(external);
  }
  if (kind === "generated") {
    if (!name.startsWith("ia_"))
      throw new Error("Use the installed ia_<id> name.");
    const { record } = await new ToolRegistry().admit(name.slice(3));
    return digest(record);
  }
  if (!builtins.has(name)) throw new Error("Unknown IA built-in.");
  return digest({
    name,
    version: PRODUCT_IDENTITY.packageVersion,
    abi: 1,
    input: z.toJSONSchema(builtins.get(name)!, {
      io: "input",
      unrepresentable: "any",
      cycles: "ref",
    }),
  });
}
export function compatible(grant: Grant) {
  return digest({
    revision: grant.revision,
    kind: grant.kind,
    operations: grant.operations,
    scope: grant.scope.map(scopeIdentity),
    effect: grant.effect,
    abi: 1,
    renderer: 1,
    model: "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a",
    layout: "r16-a32-176",
  });
}
export function checkGrant(grant: Grant) {
  const p = new Set(grant.permissions);
  if (!p.has("operate") || grant.expires_at <= Date.now())
    throw new Error("A current operation grant is required.");
  if (grant.scope.length !== new Set(grant.scope.map(scopeIdentity)).size)
    throw new Error("Duplicated workspace.");
  if (
    (p.has("capture") || p.has("shadow") || p.has("local_execution")) &&
    grant.data === "none"
  )
    throw new Error("Permit the declared assignment fields explicitly.");
  if (p.has("train") && (!p.has("capture") || !p.has("derived")))
    throw new Error("Training requires capture and continuing derived use.");
  if (
    p.has("local_execution") &&
    (!p.has("derived") || grant.effect === "opaque")
  )
    throw new Error(
      "Local execution requires derived use and a host-enforced effect boundary.",
    );
  if (
    grant.kind !== "external" &&
    (grant.operations.length !== 1 || grant.operations[0] !== grant.name)
  )
    throw new Error("Only the registered canonical IA operation is allowed.");
}
