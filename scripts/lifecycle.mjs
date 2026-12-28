import { homedir } from "node:os";
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { valid as validVersion } from "semver";
import {
  automaticSelection,
  hostPlanIdentity,
  editHostRegistrations,
  inspectHostRegistrations,
  stableServices,
} from "./register-hosts.mjs";
import { automaticHosts, clientId, clientRoutes } from "./lib/hostClients.mjs";
import {
  absent,
  activateRelease,
  activeRelease,
  deactivateRelease,
  executable,
  inspectRelease,
  launcherFilename,
  ownedLaunchers,
  releaseLayout,
  retainedReleases,
  withInstallLock,
} from "./lib/installationLifecycle.mjs";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const iaLauncher = join(packageRoot, "scripts", "ia.mjs");
const bundledRea = join(packageRoot, "research", "scripts", "rea.mjs");
const automaticIds = Object.keys(automaticHosts);
const nativeWindows = process.platform === "win32";
const self = { command: process.execPath, args: [iaLauncher] };
const find = (name) => executable(name, process.env);
// Keep the expected path for registration cleanup even if the launcher is gone.
const hasBundledRea = async () => {
  if (await absent(() => lstat(bundledRea))) return true;
  if (await absent(() => lstat(join(packageRoot, "research", "package.json"))))
    return true;
  const manifest = await absent(() =>
    readFile(join(packageRoot, "package.json"), "utf8"),
  );
  return (
    manifest !== undefined &&
    JSON.parse(manifest).files?.includes("research/package.json") === true
  );
};
const packageRea = async () =>
  (await hasBundledRea()) ? bundledRea : find("rea");
const bundledLauncherAvailable = async () =>
  (await absent(() => lstat(bundledRea)))?.isFile() === true;
const run = (execute, connection, args, timeout) =>
  execute(connection.command, [...connection.args, ...args], timeout);
const doctor = (execute, connection) =>
  run(execute, connection, ["mcp", "doctor", "--json"], 30_000);

const sourcePrerequisites = async () => {
  const names = ["git", "npm"];
  return Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await find(name)])),
  );
};

const installation = async () => {
  const home = homedir();
  const layout = releaseLayout(home);
  const canonicalRoot = await realpath(packageRoot);
  const npmPackage =
    basename(canonicalRoot) === "ia-agents" &&
    basename(dirname(canonicalRoot)) === "node_modules";
  const release = npmPackage ? null : await activeRelease(layout);
  return { home, layout, release, npmPackage };
};

const npmGlobal = async (execute) => {
  const npm = await find("npm");
  if (npm === null)
    throw new Error("Install npm and retry this npm package operation.");
  const root = (await execute(npm, ["root", "--global"], 15_000)).trim();
  const installed = await absent(() => realpath(join(root, "ia-agents")));
  if (installed !== (await realpath(packageRoot)))
    throw new Error(
      "Run this command from the global ia-agents installation. Project dependencies and transient npm caches have their own package managers.",
    );
  return npm;
};

const npmServices = async ({ remove = false } = {}) => {
  const ia = {
    name: "ia",
    launcher: process.execPath,
    args: [iaLauncher, "mcp"],
    skillName: "invent-anything",
    skillPath: join(packageRoot, "skills", "invent-anything"),
  };
  const command = await packageRea();
  if (command === null) return [ia];
  const launcher = command === bundledRea ? command : await realpath(command);
  const direct = /[/\\]scripts[/\\]rea\.mjs$/.test(launcher);
  const skillPath = join(
    dirname(dirname(launcher)),
    "skills",
    "reverse-engineer-anything",
  );
  const includeSkill =
    direct &&
    (remove ||
      command !== bundledRea ||
      (await absent(() => lstat(join(skillPath, "SKILL.md"))))?.isFile());
  return [
    ia,
    {
      name: "rea",
      launcher: direct ? process.execPath : command,
      args: direct ? [launcher, "mcp"] : ["mcp"],
      skillName: "reverse-engineer-anything",
      ...(includeSkill ? { skillPath } : {}),
    },
  ];
};

const hostSelection = (routing, options, home) => {
  if (options.clients === undefined && options.hosts === "auto")
    return routing.filter(({ detected }) => detected === true);
  const ids =
    options.clients === undefined
      ? automaticSelection(options.hosts, home, process.env)
      : [
          ...new Set(
            options.clients.split(",").map((id) => clientId(id.trim())),
          ),
        ];
  return ids.map((id) => {
    const route = routing.find((entry) => entry.id === id);
    if (route === undefined)
      throw new Error(
        `Unknown client "${id}". See ia capabilities for the supported client IDs.`,
      );
    return route;
  });
};

const connectionPlan = (services) =>
  Object.fromEntries(
    services.map((service) => [
      service.name,
      {
        command: service.launcher,
        args: service.args ?? ["mcp"],
        skill: service.skillPath ?? null,
      },
    ]),
  );

const sourceInstallerCommand = (...args) => ({
  command: process.execPath,
  args: [join(packageRoot, "scripts", "install-source.mjs"), ...args],
});

const sourceInstaller = async (layout, options, ids) => {
  if (
    options.local &&
    !(await absent(() => lstat(join(packageRoot, "src", "main.ts"))))?.isFile()
  )
    throw new Error("--local requires an IA source checkout.");
  await ownedLaunchers(layout, true);
  const args = ["--hosts", "none"];
  if (ids.length) args.push("--clients", ids.join(","));
  if (options.local) args.push("--local");
  if (options.noPath) args.push("--no-path");
  return sourceInstallerCommand(...args);
};

const checkNpmServices = async (services, automatic) => {
  if (
    services.some(({ args }) => args[0] === bundledRea) &&
    !(await bundledLauncherAvailable())
  )
    throw new Error(
      "The package is missing its bundled REA launcher. Reinstall IA.",
    );
  if (!automatic) return;
  if (services.length < 2)
    throw new Error(
      "Install IA with bundled REA or make rea available on PATH before sharing both services with clients.",
    );
  for (const { skillPath } of services) {
    if (
      skillPath !== undefined &&
      !(await absent(() => lstat(join(skillPath, "SKILL.md"))))?.isFile()
    )
      throw new Error(`The package is missing its skill at ${skillPath}.`);
  }
};

const verifiedApproval = (plan, approval) => {
  if (approval === undefined) return undefined;
  const identity = plan.hosts[hostPlanIdentity];
  if (
    !isDeepStrictEqual(plan, approval) ||
    identity !== approval.hosts[hostPlanIdentity]
  )
    throw new Error(
      "The setup plan changed after approval. Preview setup again.",
    );
  return identity;
};

export const lifecycleSetup = async (options, execute, approvedPlan) => {
  const { home, layout, release, npmPackage } = await installation();
  const selected = hostSelection(
    clientRoutes(home, process.env),
    options,
    home,
  );
  const ids = selected
    .filter(({ route }) => route === "automatic")
    .map(({ id }) => id);
  const source = options.local || !npmPackage;
  const services = source
    ? stableServices(layout.current)
    : await npmServices();
  if (!source) await checkNpmServices(services, ids.length > 0);
  const installer =
    source && (release === null || options.local)
      ? await sourceInstaller(layout, options, ids)
      : null;
  const preview = await editHostRegistrations(services, ids);
  const plan = {
    mode: "preview",
    installation: source ? "source" : "npm",
    active_release: release,
    installer,
    clients: selected,
    connections: connectionPlan(services),
    hosts: preview,
  };
  if (!options.apply) return plan;
  const expectedPlan = verifiedApproval(plan, approvedPlan);
  if (!source && ids.length) await npmGlobal(execute);
  if (installer !== null) {
    const guard =
      expectedPlan === undefined
        ? []
        : [
            "--approved-host-plan",
            expectedPlan,
            "--approved-current",
            release?.path ?? "",
          ];
    const output = await run(execute, installer, guard, 1_200_000);
    return { ...plan, mode: "applied", installer_output: output.trim() };
  }

  const applyRegistrations = () =>
    editHostRegistrations(services, ids, { apply: true, expectedPlan });
  const hosts =
    release === null
      ? await applyRegistrations()
      : await withInstallLock(layout, async () => {
          if (!isDeepStrictEqual(await activeRelease(layout), release))
            throw new Error(
              "The active installation changed. Preview setup again.",
            );
          return applyRegistrations();
        });
  return { ...plan, mode: "applied", hosts };
};

const discoverProviders = async ({ layout, release }) => {
  const names = [
    "codex",
    "claude",
    "rustc",
    "qemu-system-x86_64",
    "qemu-system-aarch64",
    "afl-fuzz",
    "tesseract",
    "ffmpeg",
  ];
  const optional = await Promise.all(
    names.map(async (name) => ({ name, executable: await find(name) })),
  );
  const rea =
    release === null
      ? await packageRea()
      : await find(join(layout.current, "bin", launcherFilename("rea")));
  return {
    node: process.execPath,
    rea: rea === bundledRea && !(await bundledLauncherAvailable()) ? null : rea,
    optional,
    verification: "executable_discovery",
  };
};

export const lifecycleProviders = async () =>
  discoverProviders(await installation());

const checkServer = async (execute, connection) => {
  try {
    const raw = JSON.parse(await doctor(execute, connection));
    return {
      healthy: raw?.healthy === true || raw?.ok === true,
      server: raw?.server ?? null,
      ...(Array.isArray(raw?.errors) && raw.errors.length
        ? { errors: raw.errors }
        : {}),
    };
  } catch (error) {
    return {
      healthy: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};

const checkRea = (execute, { release, layout }, launcher) => {
  if (nativeWindows && release !== null)
    return checkServer(execute, {
      command: release.node,
      args: [join(layout.current, "rea", "scripts", "rea.mjs")],
    });
  if (launcher === null)
    return { healthy: false, error: "REA executable unavailable." };
  return checkServer(
    execute,
    launcher === bundledRea
      ? { command: process.execPath, args: [launcher] }
      : { command: launcher, args: [] },
  );
};

export const lifecycleDoctor = async (execute, options) => {
  const { release, layout, npmPackage } = await installation();
  const providers = await discoverProviders({ layout, release });
  const owned = release === null ? [] : await ownedLaunchers(layout);
  const services =
    release !== null
      ? stableServices(layout.current)
      : npmPackage
        ? await npmServices()
        : [];
  const hostRegistrations = services.length
    ? await inspectHostRegistrations(services, homedir(), process.env)
    : [];
  const servers = options.checkMcp
    ? {
        ia: await checkServer(execute, self),
        rea: await checkRea(execute, { release, layout }, providers.rea),
      }
    : null;
  return {
    healthy:
      (release === null || owned.length === 2) &&
      (servers === null || (servers.ia.healthy && servers.rea.healthy)),
    installation: {
      route: release !== null ? "source" : npmPackage ? "npm" : "checkout",
      release,
      owned_launchers: owned,
      retained_releases: await retainedReleases(layout),
    },
    providers,
    host_detection: clientRoutes(homedir(), process.env).filter(
      ({ detected }) => detected === true,
    ),
    host_registrations: hostRegistrations,
    source_prerequisites: await sourcePrerequisites(),
    servers,
  };
};

const validateRelease = async (execute, release) => {
  const results = await Promise.all(
    ["ia", "rea"].map((name) =>
      checkServer(execute, {
        command: release.node,
        args: [join(release.path, name, "scripts", `${name}.mjs`)],
      }),
    ),
  );
  if (results.some(({ healthy }) => !healthy))
    throw new Error(
      `Release ${release.name} failed its MCP checks. ${JSON.stringify(results)}`,
    );
  return results;
};

const npmUpdateSpec = async ({ version, archive }, execute) => {
  if (archive !== undefined) {
    if (version !== undefined)
      throw new Error("Choose an npm version or a local archive.");
    const path = resolve(archive);
    if (!path.endsWith(".tgz") || !(await absent(() => lstat(path)))?.isFile())
      throw new Error("Provide the path to an existing IA npm .tgz archive.");
    const tar = await find("tar");
    if (tar === null)
      throw new Error("Install tar to inspect an IA npm archive.");
    const manifest = await execute(
      tar,
      ["-xOzf", path, "--", "package/package.json"],
      15_000,
    );
    let metadata;
    try {
      metadata = JSON.parse(manifest);
    } catch {
      throw new Error(
        "The archive must contain exactly one valid package/package.json manifest.",
      );
    }
    if (
      metadata?.name !== "ia-agents" ||
      typeof metadata.version !== "string" ||
      validVersion(metadata.version) !== metadata.version
    )
      throw new Error(
        "The archive manifest must declare ia-agents and an exact package version.",
      );
    return { spec: path, version: metadata.version };
  }
  if (version === undefined || validVersion(version) !== version)
    throw new Error(
      "Provide an exact npm package version with --version or a local package with --archive.",
    );
  return { spec: `ia-agents@${version}`, version };
};

const checkUpdatedResearch = async (execute) => {
  if (!(await hasBundledRea())) return {};
  const research = await checkServer(execute, {
    command: process.execPath,
    args: [iaLauncher, "research"],
  });
  if (!research.healthy || research.server?.name !== "rea")
    throw new Error(
      `The updated npm package failed its research MCP check. Reinstall the previous IA archive or version with npm. ${JSON.stringify(research)}`,
    );
  return { research };
};

export const lifecycleUpdate = async (options, execute) => {
  const { layout, release, npmPackage } = await installation();
  const mode = options.apply ? "applied" : "preview";
  if (options.rollback !== undefined) {
    if (options.version !== undefined || options.archive !== undefined)
      throw new Error("Choose either a source rollback or an npm version.");
    const target = await inspectRelease(layout, options.rollback);
    await ownedLaunchers(layout, true);
    if (options.apply)
      await withInstallLock(layout, async () => {
        await activeRelease(layout);
        await validateRelease(execute, target);
        await activateRelease(layout, target);
      });
    return { mode, installation: "source", previous: release, target };
  }
  if (release !== null) {
    if (options.version !== undefined || options.archive !== undefined)
      throw new Error(
        "Source updates track the IA source branch. Use --rollback with a retained source release.",
      );
    const { command, args } = sourceInstallerCommand(
      "--hosts",
      "none",
      "--no-path",
    );
    const output = options.apply
      ? (await execute(command, args, 1_200_000)).trim()
      : null;
    return {
      mode,
      installation: "source",
      command,
      args,
      previous: release,
      retained_releases: await retainedReleases(layout),
      output,
    };
  }
  if (!npmPackage)
    throw new Error(
      "No managed installation found. Run ia setup first or update the source checkout through its version control.",
    );
  const command = await npmGlobal(execute);
  const { spec, version } = await npmUpdateSpec(options, execute);
  const args = ["install", "--global", spec];
  const plan = { mode, installation: "npm", command, args, version };
  if (!options.apply) return { ...plan, output: null, server: null };
  const output = (await execute(command, args, 300_000)).trim();
  const server = await checkServer(execute, self);
  if (!server.healthy)
    throw new Error(
      `The updated npm package failed its MCP check. Reinstall the previous IA archive or version with npm. ${JSON.stringify(server)}`,
    );
  if (server.server?.version !== version)
    throw new Error(
      `The updated MCP server did not report the expected IA package version ${version}. Reinstall the previous IA archive or version with npm.`,
    );
  return { ...plan, output, server, ...(await checkUpdatedResearch(execute)) };
};

export const lifecycleUninstall = async (options, execute) => {
  const { layout, release, npmPackage } = await installation();
  const mode = options.apply ? "applied" : "preview";
  if (release !== null) {
    const services = stableServices(layout.current);
    const launchers = await ownedLaunchers(layout);
    let hosts = await editHostRegistrations(services, automaticIds, {
      remove: true,
    });
    if (options.apply)
      hosts = await withInstallLock(layout, () =>
        editHostRegistrations(services, automaticIds, {
          remove: true,
          apply: true,
          complete: () => deactivateRelease(layout, release),
        }),
      );
    return {
      mode,
      installation: "source",
      current: layout.current,
      launchers,
      hosts,
      retained_releases: await retainedReleases(layout),
    };
  }
  if (!npmPackage) throw new Error("No managed installation found.");
  const command = await npmGlobal(execute);
  // Keep registrations for independently installed REA.
  const services = (await npmServices({ remove: true })).filter(
    ({ name, args }) => name === "ia" || args[0] === bundledRea,
  );
  const args = ["uninstall", "--global", "ia-agents"];
  let output = null;
  const hosts = await editHostRegistrations(services, automaticIds, {
    remove: true,
    apply: options.apply,
    complete: async () => {
      output = (await execute(command, args, 300_000)).trim();
    },
  });
  return { mode, installation: "npm", command, args, hosts, output };
};

export const lifecycleCapabilities = () => ({
  installation_routes: ["source", "global_npm", "manual"],
  clients: clientRoutes(homedir(), process.env),
  setup: "ia setup --help",
  doctor: "ia doctor --help",
});

export { executable };
