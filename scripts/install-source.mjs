import { execFileSync, spawn } from "node:child_process";
import {
  cp,
  symlink,
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  appendFile,
  rename,
  rm,
  lstat,
  copyFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  absent,
  activeRelease,
  executable,
  ownedLaunchers,
  launcherFilename,
  releaseLayout,
  withInstallLock,
} from "./lib/installationLifecycle.mjs";

const repo = "https://github.com/Krrish2004/Invent-Anything.git";
const checkout = fileURLToPath(new URL("../", import.meta.url));
const windows = process.platform === "win32";
const services = ["rea", "ia"];
const usage =
  "node scripts/install-source.mjs [--local] [--hosts auto|both|codex|claude|cursor|none] [--clients id,...] [--no-path] [--dry-run]";

function options(args) {
  const flag = { type: "boolean" };
  const value = { type: "string" };
  const { values } = parseArgs({
    args,
    options: {
      hosts: { ...value, default: "both" },
      clients: value,
      "approved-current": value,
      "approved-host-plan": value,
      "dry-run": flag,
      "no-path": flag,
      local: flag,
      help: { ...flag, short: "h" },
    },
  });
  if (
    !["auto", "both", "codex", "claude", "cursor", "none"].includes(
      values.hosts,
    )
  )
    throw new Error(
      "Choose both, codex, claude or none for --hosts. Auto and cursor are also supported.",
    );
  if (values.clients !== undefined && !values.clients)
    throw new Error("Provide comma-separated client IDs for --clients.");
  if (
    values["approved-host-plan"] !== undefined &&
    !/^[a-f0-9]{64}$/.test(values["approved-host-plan"])
  )
    throw new Error("Invalid approved host plan.");
  return values;
}

function run(command, args, cwd, env, capture = false) {
  return execFileSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
  })?.trim();
}

// A staged build owns the lock until its active child has closed.
const cancellation = new AbortController();
const interrupt = () =>
  cancellation.abort(new Error("Installation interrupted."));
async function buildCommand(command, args, cwd, env) {
  const { signal } = cancellation;
  signal.throwIfAborted();
  const child = spawn(command, args, {
    cwd,
    env,
    stdio: ["ignore", "inherit", "inherit"],
    detached: !windows,
    windowsHide: true,
  });
  const stop = () => {
    if (child.pid === undefined || child.exitCode !== null) return;
    if (windows) child.kill();
    else {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    const status = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    signal.throwIfAborted();
    if (status !== 0) throw new Error(command + " failed (" + status + ").");
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function fetchSource(path, revision, env) {
  const git = (...args) =>
    run("git", ["-C", path, ...args], checkout, env, true);
  await mkdir(path);
  git("init", "-q");
  await buildCommand(
    "git",
    ["-C", path, "fetch", "-q", "--depth=1", repo, revision],
    checkout,
    env,
  );
  git("checkout", "-q", "--detach", revision);
  if (git("rev-parse", "HEAD") !== revision)
    throw new Error("Source revision mismatch for " + repo);
}

// Local builds never copy personal workspace state or existing dependencies.
async function copyCheckout(ia, rea) {
  const shared = [
    "package.json",
    "package-lock.json",
    ".npmrc",
    ".nvmrc",
    "tsconfig.json",
    "tsconfig.build.json",
    "src",
    "scripts",
    "native/windows/src",
    "bridge",
    "examples",
    "docs",
    "mcp.json",
    "THIRD_PARTY_NOTICES.md",
    ".claude-plugin",
    ".codex-plugin",
    ".cursor-plugin",
    "server.json",
    "LICENSE",
    "README.md",
    "install.sh",
  ];
  await copySources(checkout, ia, [
    ...shared,
    "skills",
    "native/coverage/Cargo.toml",
    "native/coverage/Cargo.lock",
    "native/coverage/src",
    "native/coverage/README.md",
    "native/coverage/browser.mjs",
    "native/coverage/cases.json",
    "native/coverage/index.html",
    "native/coverage/verify.mjs",
    ".claude/agents",
    "install.cjs",
  ]);
  await copySources(join(checkout, "research"), rea, [
    ...shared,
    ".agents/skills/reverse-engineer-anything",
    "native/linux/src",
    "patches",
    "turbo.json",
    "assets",
    "third_party",
    "licenses",
    "DISCLAIMER.md",
    "website/public/assets/licenses/dinosaur.txt",
  ]);
}

async function copySources(source, destination, files) {
  for (const file of files)
    await cp(join(source, file), join(destination, file), {
      recursive: true,
      filter: (path) =>
        !["__pycache__", ".venv", "node_modules", ".env", ".cache"].includes(
          basename(path),
        ),
    });
}

function launcher(node, script, name) {
  if (windows)
    return `@echo off\r\nsetlocal DisableDelayedExpansion\r\n"%~dp0runtime\\node.exe" "%~dp0..\\${name}\\scripts\\${name}.mjs" %*\r\n`;
  const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
  return "#!/bin/sh\nexec " + quote(node) + " " + quote(script) + ' "$@"\n';
}

async function npmRunner(node, env) {
  if (!windows) return (args, path) => buildCommand("npm", args, path, env);
  // Invoke npm's JavaScript entrypoint without running a command shell.
  const shim = await executable("npm", env);
  for (const dir of new Set([
    dirname(node),
    ...(shim ? [dirname(shim)] : []),
  ])) {
    const cli = join(dir, "node_modules", "npm", "bin", "npm-cli.js");
    if ((await absent(() => lstat(cli)))?.isFile())
      return (args, path) => buildCommand(node, [cli, ...args], path, env);
  }
  throw new Error("Install Node.js with npm and retry.");
}

async function build(stage, revision, fromCheckout, layout, node, env) {
  const npm = await npmRunner(node, env);
  const ia = join(stage, "ia");
  const rea = join(stage, "rea");
  console.log("[1/4] Staging IA and its bundled REA sources");
  if (fromCheckout) await copyCheckout(ia, rea);
  else {
    await fetchSource(ia, revision, env);
    await rename(join(ia, "research"), rea);
  }
  await mkdir(join(stage, "bin"));
  await writeFile(
    join(stage, ".ia-release"),
    [revision, revision, node].join(" ") + "\n",
  );
  for (const name of services) {
    const path = join(stage, name);
    console.log("[2/4] Building " + name + " with locked dependencies");
    try {
      await npm(["ci", "--include=dev", "--no-audit", "--no-fund"], path);
      await npm(["run", "build"], path);
    } catch (cause) {
      cancellation.signal.throwIfAborted();
      throw new Error(
        "Could not build " + name + ". The previous installation is unchanged.",
        { cause },
      );
    }
    const target = join(layout.current, name, "scripts", name + ".mjs");
    await writeFile(
      join(stage, "bin", launcherFilename(name)),
      launcher(node, target, name),
      { mode: 0o755 },
    );
  }
  if (windows) {
    await symlink(dirname(node), join(stage, "bin", "runtime"), "junction");
    const { withCompiler } = await import("./lib/windowsCompiler.mjs");
    await withCompiler(env, (compilerEnv) =>
      buildCommand(
        node,
        [
          join(ia, "scripts", "build-source-windows.mjs"),
          join(stage, "rea"),
          ia,
        ],
        stage,
        compilerEnv,
      ),
    );
  }
}

function verifyAndActivate(release, layout, node, env, flags) {
  console.log("[3/4] Checking both MCP servers");
  for (const name of services) {
    const script = join(release, name, "scripts", name + ".mjs");
    const result = JSON.parse(
      run(node, [script, "mcp", "doctor", "--json"], release, env, true),
    );
    if (!(result.healthy ?? result.ok))
      throw new Error(name + " MCP check failed. " + JSON.stringify(result));
    console.log(
      result.server.name,
      result.server.version,
      "ready,",
      (result.inventory ?? result).tools.observed,
      "tools",
    );
  }
  console.log("[4/4] Connecting coding hosts");
  const args = [
    join(release, "ia", "scripts", "register-hosts.mjs"),
    "--activate",
    release,
    layout.current,
    flags.hosts,
  ];
  if (flags.clients) args.push(flags.clients);
  run(node, args, release, {
    ...env,
    IA_APPROVED_HOST_PLAN: flags["approved-host-plan"] ?? "",
  });
}

async function addPath(layout, env) {
  if (windows) {
    // Preserve unexpanded entries, registry value kind and unrelated user settings.
    const script = `
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
try {
  $old = $key.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $kind = if ($null -eq $old) { [Microsoft.Win32.RegistryValueKind]::ExpandString } else { $key.GetValueKind('Path') }
  foreach ($entry in ([Environment]::ExpandEnvironmentVariables([string]$old) -split ';')) {
    if ($entry.TrimEnd([char]92) -eq $env:IA_INSTALL_BIN) { exit 0 }
  }
  $backup = Join-Path $env:IA_INSTALL_ROOT ('path-backup-' + [guid]::NewGuid() + '.json')
  @{value=$old;kind=[string]$kind} | ConvertTo-Json | Set-Content -LiteralPath $backup -Encoding UTF8
  $new = if ($old) { $env:IA_INSTALL_BIN + ';' + $old } else { $env:IA_INSTALL_BIN }
  $key.SetValue('Path', $new, $kind)
} finally { $key.Dispose() }`;
    run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      layout.root,
      { ...env, IA_INSTALL_BIN: layout.bin, IA_INSTALL_ROOT: layout.root },
    );
    return;
  }
  if (env.PATH?.split(delimiter).includes(layout.bin)) return;
  const shell = basename(env.SHELL || "bash");
  const bashProfile =
    process.platform === "darwin" ? ".bash_profile" : ".bashrc";
  const profile = join(
    homedir(),
    { zsh: ".zshrc", bash: bashProfile, fish: ".config/fish/config.fish" }[
      shell
    ] ?? ".profile",
  );
  const marker = "# Invent Anything user commands";
  const current = await absent(() => readFile(profile, "utf8"));
  if (current?.split("\n").includes(marker)) return;
  if (current !== undefined)
    await copyFile(profile, profile + ".ia-backup-" + Date.now());
  await mkdir(dirname(profile), { recursive: true });
  const line =
    shell === "fish"
      ? 'fish_add_path "$HOME/.local/bin"'
      : 'export PATH="$HOME/.local/bin:$PATH"';
  await appendFile(profile, "\n" + marker + "\n" + line + "\n");
}

function checkRuntime() {
  if (!["win32", "linux", "darwin"].includes(process.platform))
    throw new Error("Use Linux, macOS or Windows.");
  if (windows && process.arch !== "x64")
    throw new Error("Use x64 Node.js for the Windows process runtime.");
  const [major, minor, patch] = process.versions.node.split(".").map(Number);
  const at = (m, p) => minor > m || (minor === m && patch >= p);
  if (
    !(
      (major === 22 && at(23, 4)) ||
      (major === 24 && at(22, 1)) ||
      (major === 26 && at(12, 1)) ||
      major > 26
    )
  )
    throw new Error(
      "Unsupported Node.js " +
        process.version +
        ". Use Node 24.22.1 or newer in the 24.x line.",
    );
}

async function stagePair(layout, flags, revision, fromCheckout) {
  const active = await activeRelease(layout);
  if (
    flags["approved-host-plan"] &&
    (active?.path ?? "") !== flags["approved-current"]
  )
    throw new Error("The active installation changed. Preview setup again.");
  const node = process.execPath;
  const env = {
    ...process.env,
    HUSKY: "0",
    TURBO_TELEMETRY_DISABLED: "1",
    GOMAXPROCS: process.env.GOMAXPROCS || "3",
    GOMEMLIMIT: process.env.GOMEMLIMIT || "2800MiB",
  };
  if (windows) {
    // The metadata checks compare generated files byte for byte.
    const n = Number(env.GIT_CONFIG_COUNT ?? 0);
    env["GIT_CONFIG_KEY_" + n] = "core.autocrlf";
    env["GIT_CONFIG_VALUE_" + n] = "false";
    env.GIT_CONFIG_COUNT = String(n + 1);
  }
  const reuse =
    revision !== "local" &&
    active?.revision === revision &&
    active.rea_revision === revision &&
    active.node === node;
  await mkdir(layout.bin, { recursive: true });
  const release = reuse
    ? layout.current
    : await mkdtemp(join(layout.releases, "build-"));
  try {
    if (!reuse) await build(release, revision, fromCheckout, layout, node, env);
    else console.log("This revision is installed. Checking both servers.");
    cancellation.signal.throwIfAborted();
    verifyAndActivate(release, layout, node, env, flags);
  } catch (error) {
    if (!reuse && (await activeRelease(layout))?.path !== release)
      await rm(release, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
  if (!flags["no-path"]) {
    try {
      await addPath(layout, env);
    } catch (error) {
      throw new Error(
        "IA and REA are installed. Add " +
          layout.bin +
          " to your user PATH manually. " +
          error.message,
        { cause: error },
      );
    }
  }
  console.log(
    "Installed IA and REA. Restart your terminal and selected hosts.\nTry: ia doctor --check-mcp --json",
  );
}

export async function install(args, downloadedRevision) {
  const flags = options(args);
  if (flags.help) {
    console.log(usage);
    return;
  }
  checkRuntime();
  const layout = releaseLayout(homedir());
  if (
    flags.local &&
    (downloadedRevision ||
      !(await absent(() => lstat(join(checkout, "src/main.ts"))))?.isFile())
  )
    throw new Error("Run --local from an IA source checkout.");
  await ownedLaunchers(layout, true);
  await activeRelease(layout);
  for (const command of ["git", "npm"])
    if (!(await executable(command, process.env)))
      throw new Error("Install " + command + " and retry.");
  const dry = flags["dry-run"];
  const revision = flags.local
    ? "local"
    : (downloadedRevision ??
      (dry
        ? "main"
        : run(
            "git",
            ["ls-remote", repo, "refs/heads/main"],
            checkout,
            process.env,
            true,
          ).split(/\s/)[0]));
  if (!dry && revision !== "local" && !/^[a-f0-9]{40}$/.test(revision))
    throw new Error("Could not determine the IA source revision.");
  console.log(
    "Install IA (" + revision + ") and build REA from bundled source.",
  );
  console.log(
    "Location:",
    layout.root,
    "\nLaunchers:",
    layout.bin,
    "\nMCP servers and skills:",
    flags.clients || flags.hosts,
  );
  if (!flags["no-path"])
    console.log(
      "Add the launcher directory to your user PATH if needed (back up first).",
    );
  if (windows)
    console.log(
      "Build Windows x64 modules locally with MinGW-w64 (temporary WinLibs download if missing).",
    );
  if (dry) {
    console.log("Preview only. No files written.");
    return;
  }
  process.umask(0o077);
  await mkdir(layout.releases, { recursive: true });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.on(signal, interrupt);
  try {
    await withInstallLock(layout, () =>
      stagePair(
        layout,
        flags,
        revision,
        Boolean(flags.local || downloadedRevision),
      ),
    );
  } finally {
    for (const signal of signals) process.off(signal, interrupt);
  }
}

if (import.meta.main)
  install(process.argv.slice(2)).catch((error) => {
    console.error("IA setup failed:", error.message);
    process.exitCode = 1;
  });
