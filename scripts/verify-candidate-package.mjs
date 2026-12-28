#!/usr/bin/env node

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, existsSync } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const npm = process.env.npm_execpath;
assert.ok(
  npm,
  "Run this check through npm run verify:package or npm run verify:package:smoke",
);
const run = (
  script,
  args = [],
  { cwd = root, env = process.env, input } = {},
) =>
  execFileSync(process.execPath, [script, ...args], {
    cwd,
    env,
    input,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 120_000,
  });
// npm forwards the parent project's allowScripts as an environment option.
// The temporary smoke project declares its own lifecycle script permissions.
const npmRun = (args, cwd) =>
  run(npm, args, {
    cwd,
    env: Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => key.toLowerCase() !== "npm_config_allow_scripts",
      ),
    ),
  });
const platform = process.argv
  .find((value) => value.startsWith("--platform="))
  ?.slice("--platform=".length);

if (platform === "windows") {
  assert.ok(
    process.platform === "win32" && process.arch === "x64",
    "Use a Windows x64 host to qualify this native package.",
  );
  run(join(root, "scripts", "verify-windows-native-artifact.mjs"));
} else if (platform === "termux") {
  assert.ok(
    process.platform === "android" || Boolean(process.env.TERMUX_VERSION),
    "Use a Termux host to qualify the Termux package.",
  );
} else {
  assert.equal(platform, undefined, "Choose windows or termux.");
}

const required = [
  ".nvmrc",
  "LICENSE",
  "README.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.md",
  "dist/main.js",
  "dist/cli/lifecycleCommands.js",
  "dist/generatedPackageMetadata.js",
  "install.sh",
  "install.cjs",
  "scripts/install-source.mjs",
  "scripts/build-source-windows.mjs",
  "scripts/lib/windowsCompiler.mjs",
  "scripts/ia.mjs",
  "scripts/research-build.mjs",
  "research/LICENSE",
  "research/scripts/rea.mjs",
  "research/dist/ia-dependencies.json",
  "research/dist/mcp/main.js",
  "research/skills/reverse-engineer-anything/SKILL.md",
  "scripts/register-hosts.mjs",
  "scripts/lifecycle.mjs",
  "scripts/lib/hostClients.mjs",
  "scripts/lib/installationLifecycle.mjs",
  "mcp.json",
  "server.json",
  ".claude-plugin/plugin.json",
  ".codex-plugin/plugin.json",
  ".codex-plugin/mcp.json",
  ".cursor-plugin/plugin.json",
  "skills/invent-anything/SKILL.md",
  "skills/invent-anything/references/ledger-workflow.md",
  "docs/guides/invention/invent-anything.md",
  "docs/guides/invention/tool-creator.md",
  "docs/guides/invention/tool-inventory.md",
  "docs/guides/invention/engineering.md",
  "docs/media/workflow.png",
  "docs/media/installation.png",
  "docs/media/discovery.png",
  "docs/media/demo.mp4",
  "docs/media/source/pulse_capture.py",
  "docs/guides/invention/project-operations.md",
  "docs/guides/invention/software-recipes.md",
  "docs/development/capabilities.md",
  "native/coverage/Cargo.toml",
  "native/coverage/Cargo.lock",
  "native/coverage/src/lib.rs",
  "native/coverage/src/main.rs",
  "native/coverage/index.html",
  "native/coverage/browser.mjs",
  "native/coverage/cases.json",
  "native/coverage/verify.mjs",
  "docs/guides/invention/mcp-discovery.md",
  "docs/specs/invention/autonomous-delivery/spec.md",
];

async function checkDocumentationLinks(files) {
  const targets = new Set([...files, "."]);
  for (const file of files) {
    for (
      let parent = posix.dirname(file);
      !targets.has(parent);
      parent = posix.dirname(parent)
    ) {
      targets.add(parent);
    }
  }
  const failures = [];
  let links = 0;
  for (const file of files) {
    if (!file.endsWith(".md") || file.startsWith("research/")) continue;
    const document = (await readFile(join(root, file), "utf8")).replace(
      /^ *```.*\n[\s\S]*?^ *``` *$/gmu,
      "",
    );
    for (const [, destination] of document.matchAll(/\]\(([^\s)]+)\)/gu)) {
      if (/^(?:[a-z][a-z\d+.-]*:|#)/iu.test(destination)) continue;
      const target = posix
        .join(
          posix.dirname(file),
          decodeURIComponent(destination.split("#", 1)[0]),
        )
        .replace(/\/$/u, "");
      links++;
      if (destination.startsWith("/") || !targets.has(target)) {
        failures.push(`${file}: missing ${destination}`);
      }
    }
  }
  assert.deepEqual(failures, [], "Broken relative links in IA package docs");
  console.log(`Checked ${links} relative links in IA package docs.`);
}

async function checkFiles(pack) {
  assert.equal(pack.name, pkg.name, "Packed npm identity");
  assert.equal(pack.version, pkg.version, "Packed npm version");
  const files = new Set(pack.files.map(({ path }) => path));
  const missing = required.filter((path) => !files.has(path));
  assert.deepEqual(missing, [], "Required files missing from the npm archive");
  for (const path of files) {
    // Incremental TypeScript builds leave outputs behind when sources disappear.
    const compiled = /^dist\/(.+)\.js(?:\.map)?$/u.exec(path);
    if (compiled) {
      assert.ok(
        existsSync(join(root, "src", compiled[1] + ".ts")),
        `Orphaned build output ${path}. Clean dist and rebuild before packaging.`,
      );
    }
    assert.doesNotMatch(
      path,
      /^(?:tests|src|node_modules|\.git|\.cache|\.ia)\/|(?:^|\/)\.env(?:\.|$)/u,
      `Unexpected release file ${path}`,
    );
  }
  const nativeFiles = [
    "native/windows/build/manifest.json",
    "native/windows/build/rea-windows-x64.node",
  ];
  const nativeCount = nativeFiles.filter((path) => files.has(path)).length;
  assert.ok(
    nativeCount === 0 || nativeCount === 2,
    "The optional Windows addon and manifest must ship together",
  );
  await checkDocumentationLinks(files);
  console.log(`Checked ${files.size} files for ${pack.id}.`);
}

async function verifyInstalled(directory) {
  const installed = join(directory, "node_modules", pkg.name);
  const cli = join(installed, pkg.bin.ia);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(IA_|REA_|SCULTA_|COMPLETE$)/iu.test(name),
    ),
  );
  env.HOME = env.USERPROFILE = directory;
  env.XDG_CONFIG_HOME = join(directory, "config");
  env.XDG_CACHE_HOME = join(directory, "cache");
  env.IA_CONFIG_HOME = join(directory, "ia-config");
  env.IA_TOOL_HOME = join(directory, "tools");
  const session = { cwd: directory, env };
  for (const alias of Object.keys(pkg.bin)) {
    const shim = join(
      directory,
      "node_modules",
      ".bin",
      process.platform === "win32" ? `${alias}.cmd` : alias,
    );
    await access(shim);
    assert.equal(
      run(
        process.platform === "win32" ? join(installed, pkg.bin[alias]) : shim,
        ["--version"],
        session,
      ).trim(),
      pkg.version,
      `Installed ${alias} version`,
    );
  }
  const workflows = JSON.parse(
    run(cli, ["guided-workflows", "--action", "list", "--json"], session),
  );
  assert.ok(
    workflows.workflows.some(
      ({ workflow_id }) => workflow_id === "invent_anything",
    ),
    "Installed CLI guidance",
  );
  const doctor = JSON.parse(run(cli, ["mcp", "doctor", "--json"], session));
  assert.equal(doctor.ok, true, "Installed MCP startup");
  assert.equal(doctor.profile, "full", "Installed default MCP catalog profile");
  assert.equal(doctor.tools.observed, 47, "Installed built-in IA tools");
  assert.equal(doctor.resources.observed, 7, "Installed IA resource templates");
  assert.equal(doctor.prompts.observed, 9, "Installed IA workflows");
  assert.equal(
    doctor.prompts.observed,
    workflows.workflows.length,
    "Installed MCP prompt count matches the full CLI workflow inventory",
  );
  assert.equal(doctor.server.version, pkg.version, "Installed MCP version");
  const research = JSON.parse(
    run(cli, ["research", "mcp", "doctor", "--json"], session),
  );
  assert.equal(
    research.healthy ?? research.ok,
    true,
    "Bundled research startup",
  );
  assert.equal((research.inventory ?? research).tools.observed, 303);
  assert.equal(
    run(cli, ["sculta", "--version"], session).trim(),
    "sculta " + pkg.dependencies["sculta-3d"],
    "Installed Sculta version",
  );
  const box = JSON.parse(
    run(cli, ["sculta", "eval", "--json", "--strict", "-"], {
      ...session,
      input: "block = box(2,3,4)\n",
    }),
  );
  assert.equal(box.ok, true, "Installed Sculta strict evaluation");
  assert.equal(box.parts.block.volume, 24, "Installed Sculta box volume");
  assert.equal(box.parts.block.surface_area, 52, "Installed Sculta box area");
  assert.equal(box.parts.block.watertight, true, "Installed Sculta topology");
}

async function retainPlatformPackage(directory, pack) {
  const folder = join(root, ".cache", "release");
  await mkdir(folder, { recursive: true });
  const filename = `${pkg.name}-${pkg.version}-${platform}-${process.arch}.tgz`;
  const from = join(directory, pack.filename);
  const destination = join(folder, filename);
  const hash = createHash("sha256")
    .update(await readFile(from))
    .digest("hex");
  await copyFile(from, destination, constants.COPYFILE_EXCL);
  try {
    await writeFile(`${destination}.sha256`, `${hash}  ${filename}\n`, {
      flag: "wx",
    });
  } catch (error) {
    await unlink(destination);
    throw error;
  }
  console.log(`Qualified npm archive: ${destination}`);
}

if (platform === undefined && !process.argv.includes("--smoke")) {
  const [pack] = JSON.parse(
    npmRun(["pack", "--ignore-scripts", "--dry-run", "--json"]),
  );
  await checkFiles(pack);
} else {
  const directory = await mkdtemp(join(tmpdir(), "ia-package-smoke-"));
  try {
    const [pack] = JSON.parse(
      npmRun([
        "pack",
        "--ignore-scripts",
        "--json",
        "--pack-destination",
        directory,
      ]),
    );
    await checkFiles(pack);
    await writeFile(
      join(directory, "package.json"),
      JSON.stringify({
        private: true,
        allowScripts: { [pkg.name + "@" + pkg.version]: true },
      }),
    );
    npmRun(
      [
        "install",
        "--omit=dev",
        "--no-audit",
        "--no-fund",
        ...(process.argv.includes("--online") ? [] : ["--offline"]),
        join(directory, pack.filename),
      ],
      directory,
    );
    await verifyInstalled(directory);
    console.log(`Installed and started ${pack.id} in a temporary prefix.`);
    if (platform !== undefined) await retainPlatformPackage(directory, pack);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
