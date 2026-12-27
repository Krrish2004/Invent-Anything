import {
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
} from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import writeFileAtomic from "write-file-atomic";
import { z } from "zod";
import { mcpInputSchemaProfileSchema } from "./mcpInputSchemaProfile.js";
import { mcpOutputSchemaProfileSchema } from "./mcpOutputSchemaProfile.js";
import { mcpToolCatalogProfileSchema } from "./mcpToolCatalogProfile.js";
import {
  mcpInputBudgetSchema,
  DEFAULT_MCP_MAX_INPUT_ELEMENTS,
} from "./mcpInputBudget.js";
import {
  mcpResponseBudgetSchema,
  MINIMUM_RESPONSE_BYTES,
} from "./mcpResponseBudget.js";
import {
  mcpInitializeBudgetMsSchema,
  mcpToolsListBudgetMsSchema,
  mcpFirstCatalogBudgetMsSchema,
  mcpDoctorDeadlineMsSchema,
} from "./mcpStartupBudgets.js";
import { processStartConfigurationSchema } from "./processStart.js";
import { absoluteLocalPathStringSchema } from "../domain/localPath.js";

import {
  IA_TOOL_FAMILIES,
  MCP_TOOLS_LIST_PAGE_BYTES_DEFAULT,
  resolveIaToolFamilies,
  resolveIaToolsListPageBytes,
} from "./iaMcpDiscoverySettings.js";
const accepted = (parse: (s: string) => unknown) =>
  z.string().refine((v) => {
    try {
      parse(v);
      return true;
    } catch {
      return false;
    }
  });
const definitions = {
  IA_LOG_LEVEL: [processStartConfigurationSchema.shape.IA_LOG_LEVEL, "silent"],
  IA_MCP_INPUT_SCHEMA_PROFILE: [mcpInputSchemaProfileSchema, "compact"],
  IA_MCP_OUTPUT_SCHEMA_PROFILE: [mcpOutputSchemaProfileSchema, "full"],
  IA_MCP_MAX_INPUT_ELEMENTS: [
    mcpInputBudgetSchema,
    String(DEFAULT_MCP_MAX_INPUT_ELEMENTS),
  ],
  IA_MCP_MAX_RESPONSE_BYTES: [
    mcpResponseBudgetSchema,
    String(MINIMUM_RESPONSE_BYTES),
  ],
  IA_MCP_TOOL_CATALOG_PROFILE: [mcpToolCatalogProfileSchema, "full"],
  IA_MCP_TOOL_FAMILIES: [
    accepted(resolveIaToolFamilies),
    IA_TOOL_FAMILIES.join(","),
  ],
  IA_MCP_TOOLS_LIST_PAGE_BYTES: [
    accepted(resolveIaToolsListPageBytes),
    String(MCP_TOOLS_LIST_PAGE_BYTES_DEFAULT),
  ],
  IA_MCP_INITIALIZE_BUDGET_MS: [mcpInitializeBudgetMsSchema, "15000"],
  IA_MCP_TOOLS_LIST_BUDGET_MS: [mcpToolsListBudgetMsSchema, "5000"],
  IA_MCP_FIRST_CATALOG_BUDGET_MS: [mcpFirstCatalogBudgetMsSchema, "20000"],
  IA_MCP_DOCTOR_DEADLINE_MS: [mcpDoctorDeadlineMsSchema, "30000"],
} as const;
type Key = keyof typeof definitions;
const keys = Object.keys(definitions) as Key[];
const keySchema = z.enum(keys);
const values = z
  .partialRecord(keySchema, z.string().max(512))
  .superRefine((data, ctx) => {
    for (const key of keys) {
      const value = data[key];
      if (value !== undefined && !definitions[key][0].safeParse(value).success)
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "Invalid value for " + key,
        });
    }
  });
type Values = z.output<typeof values>;
const settingsPath = () =>
  join(
    process.env.IA_CONFIG_HOME ||
      join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "ia"),
    "settings.json",
  );
async function load(path: string): Promise<Values> {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.size > 65536)
      throw new Error(
        "Expected a regular IA settings file under 64 KiB at " + path,
      );
    const raw = await readFile(path, "utf8");
    return values.parse(JSON.parse(raw));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(
      "Cannot load IA settings at " +
        path +
        ". Check the settings keys and values or restore the adjacent backup. Preview recovery with ia config --recover.",
      { cause },
    );
  }
}

export async function settingsHealth() {
  const path = settingsPath();
  try {
    await load(path);
    return { healthy: true, path };
  } catch (cause) {
    return {
      healthy: false,
      path,
      error:
        cause instanceof Error ? cause.message : "Cannot load IA settings.",
    };
  }
}

export async function recoverSettings(apply: boolean) {
  const path = settingsPath();
  const info = await lstat(path);
  if (!info.isFile()) throw new Error("Expected a regular settings file.");
  try {
    await load(path);
  } catch {
    if (!apply)
      return {
        path,
        preview: true,
        action: "Move invalid settings to an adjacent backup and use defaults.",
      };
    const lock = path + ".lock";
    const handle = await open(lock, "wx", 0o600);
    try {
      const current = await lstat(path);
      if (current.ino !== info.ino || current.ctimeMs !== info.ctimeMs)
        throw new Error("Settings changed. Inspect and retry.");
      const backup = path + ".invalid-" + randomUUID();
      await rename(path, backup);
      return { path, backup, preview: false };
    } finally {
      await handle.close();
      await unlink(lock);
    }
  }
  throw new Error("Settings are valid. Use --unset NAME to remove a setting.");
}

const inherited = new Set<Key>();
export async function initializeEngineeringSettings() {
  const stored = await load(settingsPath());
  for (const key of keys) {
    if (process.env[key] === undefined && stored[key] !== undefined) {
      process.env[key] = stored[key];
      inherited.add(key);
    }
  }
}
const inspectSchema = z.strictObject({
  key: keySchema.optional(),
  workspace: absoluteLocalPathStringSchema.optional(),
});
const updateSchema = z.strictObject({
  set: values.optional(),
  unset: z.array(keySchema).max(keys.length).optional(),
  apply: z.boolean().optional(),
});
async function inspect(input: unknown) {
  const { key, workspace } = inspectSchema.parse(input);
  const path = settingsPath();
  const stored = await load(path);
  const settings = (key ? [key] : keys).map((name) => {
    const environment = inherited.has(name) ? undefined : process.env[name];
    const next_start = environment ?? stored[name] ?? definitions[name][1];
    const effective = process.env[name] ?? definitions[name][1];
    return {
      name,
      effective,
      origin: inherited.has(name)
        ? "user"
        : environment !== undefined
          ? "environment"
          : "default",
      next_start,
      next_origin:
        environment !== undefined
          ? "environment"
          : stored[name] !== undefined
            ? "user"
            : "default",
      stored: stored[name] ?? null,
      default: definitions[name][1],
      restart_required: next_start !== effective,
    };
  });
  if (!workspace) return { path, settings };
  const { readInventionConfig } =
    await import("../invention/InventionConfigFile.js");
  const result = await readInventionConfig(
    workspace,
    "inspect_engineering_settings",
  );
  if (!result.ok) throw result.error;
  return {
    path,
    settings,
    project: {
      path: join(workspace, ".ia", "config.json"),
      configured_fields: Object.keys(result.value).sort(),
      edit_with: "configure_invention",
    },
  };
}
async function update(input: unknown, signal: AbortSignal) {
  const { set = {}, unset = [], apply = false } = updateSchema.parse(input);
  if (!Object.keys(set).length && !unset.length)
    throw new Error("Supply set or unset.");
  const path = settingsPath(),
    current = await load(path);
  const next = { ...current, ...set };
  for (const key of unset) {
    if (Object.hasOwn(set, key)) throw new Error("Cannot set and unset " + key);
    delete next[key];
  }
  const changed = keys.filter((k) => current[k] !== next[k]);
  const plan = { path, changed, previous: current, next, preview: !apply };
  if (!apply || !changed.length) return { ...plan, written: false };
  signal.throwIfAborted();
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lock = path + ".lock";
  const handle = await open(lock, "wx", 0o600);
  try {
    if (!isDeepStrictEqual(current, await load(path)))
      throw new Error("Settings changed. Inspect and retry.");
    let backup: string | null = path + ".backup-" + randomUUID();
    try {
      await copyFile(path, backup, constants.COPYFILE_EXCL);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
      backup = null;
    }
    signal.throwIfAborted();
    await writeFileAtomic(path, JSON.stringify(next, null, 2) + "\n", {
      mode: 0o600,
    });
    return { ...plan, written: true, backup, restart_required: true };
  } finally {
    await handle.close();
    await unlink(lock);
  }
}
export const settingsOperations = {
  inspect_engineering_settings: {
    name: "inspect_engineering_settings",
    description:
      "Show effective IA settings, defaults, environment overrides and optional project configuration field names.",
    inputSchema: inspectSchema,
    readOnly: true,
    run: inspect,
  },
  update_engineering_settings: {
    name: "update_engineering_settings",
    description:
      "Preview user settings changes with set (string values) or unset. Explicit apply:true saves with backup. Restart to activate.",
    inputSchema: updateSchema,
    readOnly: false,
    run: update,
  },
} as const;
