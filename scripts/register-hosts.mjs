#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readlink,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { applyEdits, modify } from "jsonc-parser";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import writeFileAtomic from "write-file-atomic";

const usage =
  "Run node scripts/register-hosts.mjs <absolute release root> <both|codex|claude|none>.";
const hosts = {
  codex: {
    config: (home) =>
      join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml"),
    skills: (home) => join(home, ".agents", "skills"),
    key: "mcp_servers",
  },
  claude: {
    config: (home) =>
      join(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json"),
    skills: (home) =>
      join(process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "skills"),
    key: "mcpServers",
  },
};

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const absent = async (operation) => {
  try {
    return await operation();
  } catch (cause) {
    if (cause?.code === "ENOENT") return undefined;
    throw cause;
  }
};

const decodeConfiguration = (id, text, path) => {
  try {
    const document = id === "codex" ? parseToml(text) : JSON.parse(text);
    if (isRecord(document)) return document;
  } catch {
    // Configurations may contain credentials. Do not echo parser excerpts.
  }
  throw new Error(
    `Cannot read ${path} as a ${id === "codex" ? "TOML" : "JSON"} object.`,
  );
};

const readConfig = async (path) => {
  const info = await absent(() => lstat(path));
  if (info === undefined) return undefined;
  if (!info.isFile())
    throw new Error(`Host configuration must be a regular file at ${path}.`);
  return { bytes: await readFile(path), mode: info.mode & 0o777 };
};

const sameConnection = (saved, entry) =>
  isRecord(saved) &&
  saved.command === entry.command &&
  isDeepStrictEqual(saved.args, entry.args) &&
  saved.url === undefined &&
  (saved.type === undefined || saved.type === "stdio") &&
  saved.enabled !== false;

const appendToml = (text, document, additions, path) => {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const key = hosts.codex.key;
  const block = stringifyToml({ [key]: additions })
    .trimEnd()
    .replaceAll("\n", newline);
  const separator =
    text.length === 0 ? "" : text.endsWith("\n") ? newline : newline.repeat(2);
  const edited = `${text}${separator}${block}${newline}`;
  try {
    const entries = parseToml(block)[key];
    const servers = Object.assign(Object.create(null), document[key], entries);
    const expected = Object.assign(Object.create(null), document, {
      [key]: servers,
    });
    if (isDeepStrictEqual(parseToml(edited), expected)) return edited;
  } catch {
    // An inline table is closed to later declarations in TOML.
  }
  throw new Error(
    `Cannot add MCP tables while preserving ${path}. Define the existing mcp_servers using standard TOML tables.`,
  );
};

const addJsonServers = (text, newEntries, expected, path) => {
  let edited = text;
  const options = {
    formattingOptions: {
      insertSpaces: true,
      tabSize: 2,
      eol: text.includes("\r\n") ? "\r\n" : "\n",
    },
  };
  for (const [name, connection] of Object.entries(newEntries))
    edited = applyEdits(
      edited,
      modify(edited, [hosts.claude.key, name], connection, options),
    );
  if (!isDeepStrictEqual(decodeConfiguration("claude", edited, path), expected))
    throw new Error(`Cannot add MCP servers while preserving ${path}.`);
  return edited.endsWith("\n")
    ? edited
    : edited + options.formattingOptions.eol;
};

const prepareConfiguration = async (selection, path, services) => {
  const before = await readConfig(path);
  const text =
    before === undefined
      ? selection.id === "codex"
        ? ""
        : "{}\n"
      : new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          before.bytes,
        );
  const document = decodeConfiguration(selection.id, text, path);
  const savedServers = document[selection.key];
  if (savedServers !== undefined && !isRecord(savedServers))
    throw new Error(
      `The ${selection.key} setting in ${path} must be an object.`,
    );
  const servers = savedServers ?? {};
  const additions = {};
  for (const service of services) {
    const connection = {
      command: service.launcher,
      args: ["mcp"],
    };
    if (Object.hasOwn(servers, service.name)) {
      if (!sameConnection(servers[service.name], connection))
        throw new Error(
          `The ${service.name} MCP entry in ${path} conflicts with this release. Review the existing entry before registering this release.`,
        );
      continue;
    }
    additions[service.name] =
      selection.id === "claude" ? { type: "stdio", ...connection } : connection;
  }
  if (Object.keys(additions).length === 0) return undefined;
  const expected = {
    ...document,
    [selection.key]: { ...servers, ...additions },
  };
  const edited =
    selection.id === "codex"
      ? appendToml(text, document, additions, path)
      : addJsonServers(text, additions, expected, path);
  return { path, before, edited };
};

const prepareSkill = async (directory, service) => {
  const path = join(directory, service.skillName);
  const info = await absent(() => lstat(path));
  if (info === undefined) return { path, target: service.skillPath };
  if (
    info.isSymbolicLink() &&
    resolve(directory, await readlink(path)) === service.skillPath
  )
    return undefined;
  throw new Error(
    `The existing skill at ${path} conflicts with this release. Review it before registering this release.`,
  );
};

const servicesIn = async (release) => {
  const scriptPackage = fileURLToPath(new URL("../", import.meta.url));
  const source =
    basename(scriptPackage) === "ia" ? dirname(scriptPackage) : release;
  const services = [
    ["ia", "invent-anything"],
    ["rea", "reverse-engineer-anything"],
  ].map(([name, skillName]) => ({
    name,
    skillName,
    launcher: join(release, "bin", name),
    skillPath: join(release, name, "skills", skillName),
  }));
  for (const { name, skillName } of services) {
    for (const path of [
      join(source, "bin", name),
      join(source, name, "scripts", `${name}.mjs`),
      join(source, name, "skills", skillName, "SKILL.md"),
    ]) {
      if (!(await absent(() => stat(path)))?.isFile())
        throw new Error(`Release is missing a regular file at ${path}.`);
    }
  }
  return services;
};

const assertConfigCurrent = async ({ path, before }) => {
  const current = await readConfig(path);
  if (
    before === undefined
      ? current !== undefined
      : current === undefined || !current.bytes.equals(before.bytes)
  )
    throw new Error(
      `Host configuration changed while registering ${path}. Rerun to use the latest settings.`,
    );
};

const saveBackup = async (config) => {
  if (config.before === undefined) return;
  const backup = `${config.path}.ia-backup-${randomUUID()}`;
  await writeFile(backup, config.before.bytes, { mode: 0o600, flag: "wx" });
  process.stdout.write(`Backed up ${config.path} to ${backup}.\n`);
};

const saveConfiguration = async (config) => {
  await mkdir(dirname(config.path), { recursive: true });
  await assertConfigCurrent(config);
  if (config.before === undefined) {
    await writeFile(config.path, config.edited, { mode: 0o600, flag: "wx" });
  } else {
    await writeFileAtomic(config.path, config.edited, {
      mode: config.before.mode,
    });
  }
};

const register = async (args) => {
  const [root, selection] = args;
  if (
    args.length !== 2 ||
    !isAbsolute(root ?? "") ||
    !["both", "codex", "claude", "none"].includes(selection)
  )
    throw new Error(usage);
  if (selection === "none") return;
  const services = await servicesIn(resolve(root));
  const ids = selection === "both" ? ["codex", "claude"] : [selection];
  const home = homedir();
  const configs = [];
  const links = [];
  for (const id of ids) {
    const host = hosts[id];
    const config = await prepareConfiguration(
      { id, key: host.key },
      host.config(home),
      services,
    );
    if (config !== undefined) configs.push(config);
    for (const service of services) {
      const link = await prepareSkill(host.skills(home), service);
      if (link !== undefined) links.push(link);
    }
  }

  for (const config of configs) await assertConfigCurrent(config);
  for (const config of configs) await saveBackup(config);
  for (const { path, target } of links) {
    await mkdir(dirname(path), { recursive: true });
    await symlink(
      target,
      path,
      process.platform === "win32" ? "junction" : "dir",
    );
  }
  for (const config of configs) await saveConfiguration(config);
  process.stdout.write(
    `IA and REA are registered for ${ids.map((id) => (id === "codex" ? "Codex" : "Claude Code")).join(" and ")}.\n`,
  );
};

try {
  await register(process.argv.slice(2));
} catch (cause) {
  process.stderr.write(
    `${cause instanceof Error ? cause.message : String(cause)}\n`,
  );
  process.exitCode = 1;
}
