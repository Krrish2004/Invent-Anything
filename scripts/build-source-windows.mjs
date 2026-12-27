import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { executable } from "./lib/installationLifecycle.mjs";

const nodeVersion = "22.19.0";
const headerName = `node-v${nodeVersion}-headers.tar.gz`;
const headerSha256 =
  "183bdc17092336ad21e01a425d238e85db4ee077ae3caa0547ff1fbda07d9bd8";
const toolPrefix = "x86_64-w64-mingw32";
const sharedSources = ["addon.cc", "filesystem.cc", "process.cc"];
const sourceFiles = {
  "ia-agents": sharedSources,
  "rea-agents": [...sharedSources, "process_sample.cc", "ui.cc"],
};

const capture = (program, args, options = {}) =>
  spawnSync(program, args, {
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    ...options,
  });

const command = (program, args, options) => {
  const result = capture(program, args, options);
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `${program} failed (${result.status ?? result.signal}).\n${result.stdout}${result.stderr}`,
    );
  return result.stdout;
};

export const discoverCompiler = async () => {
  if (process.platform !== "win32" || process.arch !== "x64") return null;
  const drive = process.env.SystemDrive ?? "C:";
  const directories = [
    ...(process.env.PATH ?? "").split(delimiter).filter(Boolean),
    `${drive}\\msys64\\ucrt64\\bin`,
    `${drive}\\msys64\\mingw64\\bin`,
  ];
  for (const directory of new Set(directories)) {
    if (!isAbsolute(directory)) continue;
    const gcc =
      (await executable(
        join(directory, `${toolPrefix}-g++.exe`),
        process.env,
      )) ?? (await executable(join(directory, "g++.exe"), process.env));
    const dlltool =
      (await executable(
        join(directory, `${toolPrefix}-dlltool.exe`),
        process.env,
      )) ?? (await executable(join(directory, "dlltool.exe"), process.env));
    if (gcc && dlltool) {
      const probe = capture(gcc, ["-dumpmachine"], { timeout: 10_000 });
      if (probe.status === 0 && probe.stdout.trim() === toolPrefix)
        return { gcc, dlltool };
    }
  }
  return null;
};

const headersIn = async (temporary) => {
  const systemTar = join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "tar.exe",
  );
  const tar =
    (await executable(systemTar, process.env)) ??
    (await executable("tar.exe", process.env));
  if (!tar)
    throw new Error(
      "Windows tar.exe is required to extract the pinned Node.js headers.",
    );
  const response = await fetch(
    `https://nodejs.org/dist/v${nodeVersion}/${headerName}`,
    {
      signal: AbortSignal.timeout(60_000),
    },
  );
  if (!response.ok)
    throw new Error(
      `Node.js header download failed with HTTP ${response.status}.`,
    );
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== headerSha256)
    throw new Error("Node.js header archive SHA-256 mismatch.");
  await writeFile(join(temporary, headerName), bytes);
  command(tar, ["-xzf", headerName], { cwd: temporary });
  return join(temporary, `node-v${nodeVersion}`, "include", "node");
};

const build = async (root, compiler, temporary, headers) => {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  if (!Object.hasOwn(sourceFiles, pkg.name))
    throw new Error(`Expected a staged IA or REA source project at ${root}.`);
  const relative = join("native", "windows");
  const names = sourceFiles[pkg.name].map((name) =>
    join(relative, "src", name),
  );
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"),
  );
  env.Path = [dirname(compiler.gcc), process.env.PATH]
    .filter(Boolean)
    .join(delimiter);
  const {
    WINDOWS_NATIVE_ARTIFACT,
    createWindowsNativeManifest,
    validateWindowsNativeDelayImports,
  } = await import(
    pathToFileURL(join(root, "dist", "domain", "windowsNativeArtifact.js")).href
  );

  const symbols = new Set();
  for (const name of names) {
    const source = await readFile(join(root, name), "utf8");
    for (const [, symbol] of source.matchAll(/\b(napi_[a-z0-9_]+)\s*\(/gu))
      symbols.add(symbol);
  }
  // Mirror the package artifact builders. GNU delay imports require this
  // import library shape and the native loader's dedicated writable IAT.
  await writeFile(
    join(temporary, "node-api.def"),
    `LIBRARY node.exe\nEXPORTS\n${[...symbols].sort().join("\n")}\n`,
  );
  command(compiler.dlltool, ["-d", "node-api.def", "-y", "libnode-api.a"], {
    cwd: temporary,
    env,
  });
  const output = join(relative, "build", WINDOWS_NATIVE_ARTIFACT.artifact);
  await mkdir(join(root, relative, "build"), { recursive: true });
  command(
    compiler.gcc,
    [
      "-std=c++17",
      "-O2",
      `-DNAPI_VERSION=${WINDOWS_NATIVE_ARTIFACT.nodeApiVersion}`,
      "-D_WIN32_WINNT=0x0A00",
      "-shared",
      "-static",
      "-static-libgcc",
      "-static-libstdc++",
      "-Wl,--no-insert-timestamp",
      `-I${headers}`,
      ...names,
      join(temporary, "libnode-api.a"),
      "-ladvapi32",
      "-lbcrypt",
      "-lgdi32",
      "-lntdll",
      "-lole32",
      "-loleaut32",
      "-luser32",
      "-lwindowscodecs",
      "-o",
      output,
    ],
    { cwd: root, env },
  );

  const bytes = await readFile(join(root, output));
  const delayImports = validateWindowsNativeDelayImports?.(bytes);
  if (delayImports && !delayImports.ok) throw delayImports.error;
  const manifest = createWindowsNativeManifest(pkg.version, bytes);
  if (!manifest.ok) throw manifest.error;
  await writeFile(
    join(root, relative, "build", "manifest.json"),
    `${JSON.stringify(manifest.value, null, 2)}\n`,
  );
  const loader = pathToFileURL(
    join(root, "dist", "windows", "WindowsNativeLoader.js"),
  ).href;
  command(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
    const { systemWindowsNativeAuthority } = await import(process.argv[1]);
    const result = systemWindowsNativeAuthority();
    if (!result.available) throw new Error(result.reason);
  `,
      loader,
    ],
    { cwd: root },
  );
  console.log(`${pkg.name} Windows native authority ready.`);
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const roots = process.argv.slice(2);
  if (roots.length === 0 || roots.some((root) => !isAbsolute(root)))
    throw new Error(
      "Pass the absolute path to one or more already built source projects.",
    );
  if (process.platform !== "win32" || process.arch !== "x64")
    throw new Error("Windows native builds require Windows x64 Node.js.");
  const compiler = await discoverCompiler();
  if (!compiler)
    throw new Error(
      "Install x64 MinGW-w64 with GNU g++ and dlltool, or add them to PATH.",
    );
  const temporary = await mkdtemp(join(tmpdir(), "ia-windows-build-"));
  try {
    const headers = await headersIn(temporary);
    for (const root of roots) await build(root, compiler, temporary, headers);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
