#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  readlink,
  realpath,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { applyEdits, modify } from "jsonc-parser";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import writeFileAtomic from "write-file-atomic";
import {
  automaticHosts as hosts,
  clientId,
  clientRoutes,
} from "./lib/hostClients.mjs";
import {
  absent,
  directoryLinkType,
  launcherFilename,
  prepareActivation,
} from "./lib/installationLifecycle.mjs";

const usage =
  "Run node scripts/register-hosts.mjs <absolute release root> <both|auto|codex|claude|cursor|none>.";
const windows = process.platform === "win32";

const isRecord = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const decodeBytes = (bytes) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);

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

const sameConnection = (saved, entry, identityFields) =>
  isRecord(saved) &&
  saved.command === entry.command &&
  isDeepStrictEqual(saved.args, entry.args) &&
  !identityFields.some((field) => Object.hasOwn(saved, field)) &&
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

const editJsonServers = (text, changes, expected, path) => {
  let edited = text;
  const options = {
    formattingOptions: {
      insertSpaces: true,
      tabSize: 2,
      eol: text.includes("\r\n") ? "\r\n" : "\n",
    },
  };
  for (const [name, connection] of Object.entries(changes))
    edited = applyEdits(
      edited,
      modify(edited, [hosts.claude_code.key, name], connection, options),
    );
  if (!isDeepStrictEqual(decodeConfiguration("claude", edited, path), expected))
    throw new Error(`Cannot add MCP servers while preserving ${path}.`);
  return edited.endsWith("\n")
    ? edited
    : edited + options.formattingOptions.eol;
};

const removeToml = (text, document, removals, path) => {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const key = hosts.codex.key;
  let edited = text;
  const servers = Object.assign(Object.create(null), document[key]);
  for (const name of removals) {
    const block =
      stringifyToml({ [key]: { [name]: servers[name] } })
        .trimEnd()
        .replaceAll("\n", newline) + newline;
    if (!edited.includes(block))
      throw new Error(
        `The ${name} table in ${path} changed. Remove it manually after reviewing the saved settings.`,
      );
    edited = edited.replace(block, "");
    delete servers[name];
  }
  let actual;
  try {
    actual = parseToml(edited);
  } catch {
    /* Verify the edit without exposing config bytes. */
  }
  const expected = Object.assign(Object.create(null), document, {
    [key]: servers,
  });
  if (Object.keys(servers).length === 0 && actual?.[key] === undefined)
    delete expected[key];
  if (!isDeepStrictEqual(actual, expected))
    throw new Error(
      `Cannot remove managed MCP tables while preserving ${path}.`,
    );
  return edited;
};

const hostConnection = (service, type) => ({
  ...(type === undefined ? {} : { type }),
  command: service.launcher,
  args: service.args ?? ["mcp"],
});

const managedRemoval = (connection, saved, name, path) => {
  if (saved?.command !== connection.command) return false;
  // On Windows both services and unrelated MCP servers can run in Node.
  if (
    windows &&
    connection.args.length > 1 &&
    saved.args?.[0] !== connection.args[0]
  )
    return false;
  if (
    !isDeepStrictEqual(
      Object.entries(saved).sort(),
      Object.entries(connection).sort(),
    )
  )
    throw new Error(
      `The managed ${name} MCP entry in ${path} changed. Review and remove it manually first.`,
    );
  return true;
};

export const inspectHostRegistrations = (services, home, env) =>
  Promise.all(
    Object.entries(hosts).map(async ([id, host]) => {
      const path = host.config(home, env);
      try {
        const config = await readConfig(path);
        if (config === undefined) return { id, path, status: "absent" };
        const document = decodeConfiguration(
          id,
          decodeBytes(config.bytes),
          path,
        );
        const servers = document[host.key] ?? {};
        if (!isRecord(servers)) return { id, path, status: "invalid" };
        const connections = Object.fromEntries(
          services.map((service) => {
            if (!Object.hasOwn(servers, service.name))
              return [service.name, "absent"];
            return [
              service.name,
              sameConnection(
                servers[service.name],
                hostConnection(service, host.type),
                host.identityFields ?? ["url"],
              )
                ? "managed"
                : "different",
            ];
          }),
        );
        return { id, path, status: "readable", connections };
      } catch {
        return { id, path, status: "unreadable" };
      }
    }),
  );

const prepareConfiguration = async (selection, path, services, remove) => {
  const before = await readConfig(path);
  if (remove && before === undefined) return undefined;
  const text =
    before === undefined
      ? selection.id === "codex"
        ? ""
        : "{}\n"
      : decodeBytes(before.bytes);
  const document = decodeConfiguration(selection.id, text, path);
  const savedServers = document[selection.key];
  if (savedServers !== undefined && !isRecord(savedServers))
    throw new Error(
      `The ${selection.key} setting in ${path} must be an object.`,
    );
  const servers = savedServers ?? {};
  const changes = {};
  for (const service of services) {
    const connection = hostConnection(service, selection.type);
    const saved = servers[service.name];
    if (remove) {
      if (managedRemoval(connection, saved, service.name, path))
        changes[service.name] = undefined;
      continue;
    }
    if (Object.hasOwn(servers, service.name)) {
      if (
        !sameConnection(saved, connection, selection.identityFields ?? ["url"])
      )
        throw new Error(
          `The ${service.name} MCP entry in ${path} conflicts with this release. Review the existing entry before registering this release.`,
        );
      continue;
    }
    changes[service.name] = connection;
  }
  const changedNames = Object.keys(changes);
  if (changedNames.length === 0) return undefined;
  const expected = {
    ...document,
    [selection.key]: Object.fromEntries(
      Object.entries({ ...servers, ...changes }).filter(
        ([, value]) => value !== undefined,
      ),
    ),
  };
  const edited =
    selection.id === "codex"
      ? remove
        ? removeToml(text, document, changedNames, path)
        : appendToml(text, document, changes, path)
      : editJsonServers(text, changes, expected, path);
  return { path, before, edited };
};

const prepareSkill = async (directory, service, remove) => {
  if (service.skillPath === undefined || directory === undefined)
    return undefined;
  const path = join(directory, service.skillName);
  const info = await absent(() => lstat(path));
  if (info === undefined)
    return remove ? undefined : { path, target: service.skillPath };
  if (
    info.isSymbolicLink() &&
    resolve(directory, await readlink(path)) === service.skillPath
  )
    return remove ? { path, target: service.skillPath } : undefined;
  if (remove) return undefined;
  throw new Error(
    `The existing skill at ${path} conflicts with this release. Review it before registering this release.`,
  );
};

const windowsRuntime = (release) => join(release, "bin", "runtime", "node.exe");

export const stableServices = (release) =>
  [
    ["ia", "invent-anything"],
    ["rea", "reverse-engineer-anything"],
  ].map(([name, skillName]) => ({
    name,
    skillName,
    ...(windows
      ? {
          launcher: windowsRuntime(release),
          args: [join(release, name, "scripts", `${name}.mjs`), "mcp"],
        }
      : { launcher: join(release, "bin", name) }),
    skillPath: join(release, name, "skills", skillName),
  }));

const servicesIn = async (release, selected) => {
  const scriptPackage = fileURLToPath(new URL("../", import.meta.url));
  const source =
    selected?.path ??
    (basename(scriptPackage) === "ia" ? dirname(scriptPackage) : release);
  const services = stableServices(release);
  const releaseFiles = services.flatMap(({ name, skillName }) => [
    join(source, "bin", launcherFilename(name)),
    join(source, name, "scripts", `${name}.mjs`),
    join(source, name, "skills", skillName, "SKILL.md"),
  ]);
  if (windows) releaseFiles.push(windowsRuntime(source));
  for (const path of releaseFiles) {
    if (!(await absent(() => stat(path)))?.isFile())
      throw new Error(`Release is missing a regular file at ${path}.`);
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
  if (config.before === undefined) return undefined;
  const backup = `${config.path}.ia-backup-${randomUUID()}`;
  await writeFile(backup, config.before.bytes, { mode: 0o600, flag: "wx" });
  return backup;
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

export const automaticSelection = (selection, home, env) => {
  if (selection === "none") return [];
  if (selection === "both") return ["codex", "claude_code"];
  if (selection === "auto")
    return clientRoutes(home, env)
      .filter((route) => route.route === "automatic" && route.detected)
      .map(({ id }) => id);
  return [clientId(selection)];
};

const writeHostChanges = async (
  configs,
  links,
  backups,
  { remove, complete },
) => {
  const undo = [];
  try {
    for (const config of configs) {
      await saveConfiguration(config);
      undo.push(async () => {
        const current = await readConfig(config.path);
        if (!current?.bytes.equals(Buffer.from(config.edited)))
          throw new Error(
            `Host configuration changed during recovery: ${config.path}.`,
          );
        if (config.before !== undefined)
          await writeFileAtomic(config.path, config.before.bytes, {
            mode: config.before.mode,
          });
        else await unlink(config.path);
      });
    }
    for (const { path, target } of links) {
      if (remove) {
        if (resolve(dirname(path), await readlink(path)) !== target)
          throw new Error(`Skill link changed while removing ${path}.`);
        await unlink(path);
        undo.push(() => symlink(target, path, directoryLinkType));
      } else {
        await mkdir(dirname(path), { recursive: true });
        await symlink(target, path, directoryLinkType);
        undo.push(async () => {
          if (resolve(dirname(path), await readlink(path)) !== target)
            throw new Error(`Skill link changed during recovery: ${path}.`);
          await unlink(path);
        });
      }
    }
    await complete?.();
  } catch (error) {
    const problems = [];
    for (const recover of undo.reverse()) {
      try {
        await recover();
      } catch (cause) {
        problems.push(cause.message);
      }
    }
    if (problems.length)
      throw new Error(
        `${error.message} Recovery incomplete. ${problems.join(" ")} Backups: ${backups.join(", ")}`,
        { cause: error },
      );
    throw error;
  }
};

export const hostPlanIdentity = Symbol("host registration plan");

const registrationIdentity = (configs, links) =>
  createHash("sha256")
    .update(
      JSON.stringify({
        configs: configs.map(({ path, before, edited }) => ({
          path,
          mode: before?.mode,
          before:
            before === undefined
              ? undefined
              : createHash("sha256").update(before.bytes).digest("hex"),
          edited,
        })),
        links,
      }),
    )
    .digest("hex");

export const editHostRegistrations = async (services, ids, options = {}) => {
  const {
    home = homedir(),
    env = process.env,
    apply = false,
    remove = false,
    complete,
    expectedPlan,
  } = options;
  const configs = [];
  const links = [];
  for (const id of ids) {
    if (!Object.hasOwn(hosts, id))
      throw new Error(`No automatic registration for ${id}.`);
    const host = hosts[id];
    const config = await prepareConfiguration(
      { id, ...host },
      host.config(home, env),
      services,
      remove,
    );
    if (config !== undefined) configs.push(config);
    for (const service of services) {
      const link = await prepareSkill(
        host.skills?.(home, env),
        service,
        remove,
      );
      if (link !== undefined && !links.some(({ path }) => path === link.path))
        links.push(link);
    }
  }
  const changes = {
    configs: configs.map(({ path }) => path),
    skills: links.map(({ path }) => path),
  };
  if (!apply || expectedPlan !== undefined) {
    const identity = registrationIdentity(configs, links);
    if (expectedPlan !== undefined && identity !== expectedPlan)
      throw new Error(
        "The host registration changes differ from the approved plan. Preview setup again.",
      );
    if (!apply)
      return Object.defineProperty(
        { ...changes, backups: [] },
        hostPlanIdentity,
        { value: identity },
      );
  }
  for (const config of configs) await assertConfigCurrent(config);
  const backups = [];
  for (const config of configs) {
    const backup = await saveBackup(config);
    if (backup !== undefined) backups.push(backup);
  }
  await writeHostChanges(configs, links, backups, { remove, complete });
  return { ...changes, backups };
};

const register = async (args) => {
  const activation = args[0] === "--activate" ? args[1] : undefined;
  const registration = activation === undefined ? args : args.slice(2);
  const [root, selection, clients] = registration;
  if (
    ![2, 3].includes(registration.length) ||
    !isAbsolute(root ?? "") ||
    !["both", "auto", "codex", "claude", "cursor", "none"].includes(selection)
  )
    throw new Error(usage);
  const ids =
    clients === undefined
      ? automaticSelection(selection, homedir(), process.env)
      : [...new Set(clients.split(",").map(clientId))];
  if (ids.length === 0 && activation === undefined) return;
  const prepared =
    activation === undefined
      ? undefined
      : await prepareActivation(homedir(), root, activation);
  const services = await servicesIn(resolve(root), prepared?.release);
  const result = await editHostRegistrations(services, ids, {
    apply: true,
    complete: prepared?.complete,
    expectedPlan:
      activation === undefined
        ? undefined
        : process.env.IA_APPROVED_HOST_PLAN || undefined,
  });
  for (const backup of result.backups)
    process.stdout.write(`Saved configuration backup ${backup}.\n`);
  if (ids.length)
    process.stdout.write(
      `IA and REA are registered for ${ids.map((id) => hosts[id].title).join(" and ")}.\n`,
    );
};

if (
  process.argv[1] !== undefined &&
  (await absent(() => realpath(process.argv[1]))) ===
    fileURLToPath(import.meta.url)
) {
  try {
    await register(process.argv.slice(2));
  } catch (cause) {
    process.stderr.write(
      `${cause instanceof Error ? cause.message : String(cause)}\n`,
    );
    process.exitCode = 1;
  }
}
