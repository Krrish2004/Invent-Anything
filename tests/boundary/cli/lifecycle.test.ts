import { execFile } from "node:child_process";
import {
  mkdir,
  readFile,
  readlink,
  readdir,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const execute = promisify(execFile);
const moduleURL = new URL("../../../scripts/lifecycle.mjs", import.meta.url)
  .href;
const installerPath = fileURLToPath(
  new URL("../../../scripts/install-source.mjs", import.meta.url),
);
const nativeWindows = process.platform === "win32";
const supported = process.platform === "linux" || process.platform === "darwin";
const write = async (path: string, value: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, value);
};

const fixture = async () => {
  const temporary = await createTestTempDirectory("ia-lifecycle-");
  const home = join(temporary, "temporary home");
  await mkdir(home);
  const root = join(home, ".local", "share", "invent-anything");
  const current = join(root, "current");
  const env = {
    HOME: home,
    USERPROFILE: home,
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    PATHEXT: process.env.PATHEXT,
    SHELL: "/bin/bash",
  };
  const run = async (expression: string) => {
    const { stdout } = await execute(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `const life = await import(${JSON.stringify(moduleURL)});
      const uncalled = () => { throw new Error("unexpected command"); };
      const healthy = async () => JSON.stringify({ ok: true });
      const broken = async () => JSON.stringify({ ok: false, errors: ["fixture failure"] });
      console.log(JSON.stringify(await (${expression}))); `,
      ],
      { env, timeout: 10_000 },
    );
    return JSON.parse(stdout);
  };
  const release = async (name: string, activate = false) => {
    const path = join(root, "releases", name);
    await write(
      join(path, ".ia-release"),
      `local ${"a".repeat(40)} ${process.execPath}\n`,
    );
    if (activate) {
      await symlink(path, current);
      for (const binary of ["ia", "rea"]) {
        const launcher = join(home, ".local", "bin", binary);
        await mkdir(dirname(launcher), { recursive: true });
        await symlink(join(current, "bin", binary), launcher);
      }
    }
    return path;
  };
  return { home, root, current, run, release };
};

it.runIf(supported || nativeWindows)(
  "plans and applies source setup and updates with Node, and uninstalls its owned launchers",
  async () => {
    const { current, home, release, run } = await fixture();
    const options = '{ hosts:"none", noPath:true }';
    const expected = {
      command: process.execPath,
      args: [installerPath, "--hosts", "none", "--no-path"],
    };
    await expect(
      run(`life.lifecycleSetup({ ...${options}, apply:false }, uncalled)`),
    ).resolves.toMatchObject({
      installer: expected,
      ...(nativeWindows
        ? {
            connections: {
              ia: {
                command: join(current, "bin", "runtime", "node.exe"),
                args: [join(current, "ia", "scripts", "ia.mjs"), "mcp"],
              },
              rea: {
                command: join(current, "bin", "runtime", "node.exe"),
                args: [join(current, "rea", "scripts", "rea.mjs"), "mcp"],
              },
            },
          }
        : {}),
    });
    const applied = await run(`(async () => {
        const options = ${options};
        const plan = await life.lifecycleSetup({ ...options, apply:false }, uncalled);
        return life.lifecycleSetup({ ...options, apply:true }, async (command, args) =>
          JSON.stringify({ command, args }), plan);
      })()`);
    expect(JSON.parse(applied.installer_output)).toEqual({
      command: expected.command,
      args: [
        ...expected.args,
        "--approved-host-plan",
        expect.stringMatching(/^[a-f0-9]{64}$/),
        "--approved-current",
        "",
      ],
    });
    const releasePath = await release("build-previous");
    await run(
      'life.lifecycleUpdate({ rollback:"build-previous", apply:true }, healthy)',
    );
    const launchers = ["ia", "rea"].map((name) =>
      join(home, ".local", "bin", nativeWindows ? `${name}.cmd` : name),
    );
    await expect(
      run("life.lifecycleUpdate({ apply:false }, uncalled)"),
    ).resolves.toMatchObject({ ...expected, previous: { path: releasePath } });
    await expect(
      run(`life.lifecycleUpdate({ apply:true }, async (command, args) =>
        JSON.stringify({ command, args }))`),
    ).resolves.toMatchObject({ output: JSON.stringify(expected) });
    await expect(
      run("life.lifecycleDoctor(uncalled, { checkMcp:false })"),
    ).resolves.toMatchObject({
      healthy: true,
      installation: { owned_launchers: launchers },
    });
    if (nativeWindows) {
      const calls = await run(`(async () => {
        const calls = [];
        await life.lifecycleDoctor(async (command, args) => {
          calls.push({ command, args });
          return healthy();
        }, { checkMcp:true });
        return calls;
      })()`);
      expect(calls[1]).toEqual({
        command: process.execPath,
        args: [
          join(current, "rea", "scripts", "rea.mjs"),
          "mcp",
          "doctor",
          "--json",
        ],
      });
    }
    await release("build-updated");
    await expect(
      run(
        'life.lifecycleUpdate({ rollback:"build-updated", apply:true }, broken)',
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("fixture failure"),
    });
    await expect(
      run("life.lifecycleUpdate({ apply:false }, uncalled)"),
    ).resolves.toMatchObject({ previous: { path: releasePath } });

    const active = await run(
      'life.lifecycleUpdate({ rollback:"build-updated", apply:true }, healthy)',
    );
    expect(active).toMatchObject({ target: { name: "build-updated" } });
    await expect(
      run("life.lifecycleUninstall({ apply:true }, uncalled)"),
    ).resolves.toMatchObject({
      launchers,
      retained_releases: ["build-previous", "build-updated"],
    });
    await expect(readdir(dirname(launchers[0]!))).resolves.toEqual([]);
    await expect(readlink(current)).rejects.toMatchObject({ code: "ENOENT" });
  },
);

it.runIf(supported)(
  "enumerates 40 routes and previews a manual client with both stdio commands",
  async () => {
    const { home, run } = await fixture();
    const { clients } = await run("life.lifecycleCapabilities()");
    expect(clients).toHaveLength(40);
    expect(new Set(clients.map((entry: { id: string }) => entry.id)).size).toBe(
      40,
    );
    expect(clients).toContainEqual(
      expect.objectContaining({ id: "gemini_cli", route: "automatic" }),
    );
    const setup = await run(
      'life.lifecycleSetup({ hosts:"auto", clients:"vscode", apply:false, noPath:true }, uncalled)',
    );
    expect(setup).toMatchObject({
      mode: "preview",
      clients: [
        expect.objectContaining({
          id: "vscode",
          route: "manual",
          detected: null,
        }),
      ],
      connections: { ia: { args: ["mcp"] }, rea: { args: ["mcp"] } },
      hosts: { configs: [], skills: [] },
    });
    expect(await readdir(home)).toEqual([]);
  },
);

it.runIf(supported)(
  "adds config for multiple clients and removes only owned registrations",
  async () => {
    const { home, run, release, current } = await fixture();
    await release("build-active", true);
    const gemini = join(home, ".gemini", "settings.json");
    await write(
      gemini,
      '{"approvalMode":"default","mcpServers":{"local":{"command":"local"}}}\n',
    );
    const plan =
      'life.lifecycleSetup({ hosts:"auto", clients:"codex,gemini_cli", apply:true }, uncalled)';
    const setup = await run(plan);
    expect(setup.hosts.backups).toHaveLength(1);
    expect(setup.hosts.skills).toHaveLength(2); // Codex and Gemini share the user skill directory.
    expect(await run(plan)).toMatchObject({
      hosts: { configs: [], skills: [], backups: [] },
    });
    expect(JSON.parse(await readFile(gemini, "utf8")).mcpServers.ia).toEqual({
      command: join(current, "bin", "ia"),
      args: ["mcp"],
    });
    await run("life.lifecycleUninstall({ apply:true }, uncalled)");
    expect(JSON.parse(await readFile(gemini, "utf8"))).toEqual({
      approvalMode: "default",
      mcpServers: { local: { command: "local" } },
    });
    await expect(readlink(current)).rejects.toMatchObject({ code: "ENOENT" });
  },
);

it.runIf(supported)(
  "restores original configuration when a later skill write fails",
  async () => {
    const { home, run, release } = await fixture();
    await release("build-active", true);
    const settings = join(home, ".codex", "config.toml");
    const before = 'model = "existing"\n';
    await write(settings, before);
    await symlink(
      pathToFileURL(join(home, "missing agent root")),
      join(home, ".agents"),
    );
    await expect(
      run('life.lifecycleSetup({ hosts:"codex", apply:true }, uncalled)'),
    ).rejects.toMatchObject({ code: 1 });
    expect(await readFile(settings, "utf8")).toBe(before);
    expect(await readdir(dirname(settings))).toEqual(
      expect.arrayContaining([
        "config.toml",
        expect.stringMatching(/config\.toml\.ia-backup-/),
      ]),
    );
  },
);

it.runIf(supported)(
  "keeps active release when rollback MCP checks fail and switches after success",
  async () => {
    const { root, current, run, release } = await fixture();
    const currentPath = await release("build-active", true);
    const previous = await release("build-previous");
    const request = '{ rollback:"build-previous", apply:true }';
    await expect(
      run(`life.lifecycleUpdate(${request}, broken)`),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("fixture failure"),
    });
    expect(await readlink(current)).toBe(currentPath);
    expect(await readdir(root)).not.toContain("install.lock");
    const result = await run(`life.lifecycleUpdate(${request}, healthy)`);
    expect(result.target.path).toBe(previous);
    expect(await readlink(current)).toBe(previous);
  },
);

const npmFixture = async () => {
  const temporary = await createTestTempDirectory("ia-npm-lifecycle-");
  const npmRoot = join(temporary, "global", "node_modules");
  const installed = join(npmRoot, "ia-agents");
  const state = join(temporary, "npm activity");
  const home = join(temporary, "home");
  const bin = join(temporary, "fake npm bin");
  await mkdir(home);
  await write(join(bin, "npm"), "fixture executable, commands are intercepted");
  const { chmod } = await import("node:fs/promises");
  await chmod(join(bin, "npm"), 0o700);
  for (const file of [
    "lifecycle.mjs",
    "register-hosts.mjs",
    "lib/hostClients.mjs",
    "lib/installationLifecycle.mjs",
  ]) {
    await write(
      join(installed, "scripts", file),
      await readFile(
        new URL(`../../../scripts/${file}`, import.meta.url),
        "utf8",
      ),
    );
  }
  const actualDependencies = fileURLToPath(
    new URL("../../../node_modules", import.meta.url),
  );
  await symlink(actualDependencies, join(installed, "node_modules"));
  const run = async (
    expression: string,
    { version = "1.2.3", failUninstall = false } = {},
  ) => {
    const { stdout } = await execute(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
      import { execFile } from "node:child_process";
      import { appendFile } from "node:fs/promises";
      import { basename } from "node:path";
      import { promisify } from "node:util";
      const exec = promisify(execFile);
      const life = await import(${JSON.stringify(pathToFileURL(join(installed, "scripts", "lifecycle.mjs")).href)});
      const command = async (runner, args) => {
        if (basename(runner) === "npm") {
          if (args[0] === "root") return ${JSON.stringify(npmRoot)};
          await appendFile(${JSON.stringify(state)}, JSON.stringify(args) + "\\n");
          if (${failUninstall} && args[0] === "uninstall") throw new Error("intentional npm failure");
          return "npm fixture";
        }
        if (runner === process.execPath)
          return JSON.stringify({ ok: true, server: { name: "ia", version: ${JSON.stringify(version)} } });
        return (await exec(runner, args)).stdout;
      };
      console.log(JSON.stringify(await (${expression})));
    `,
      ],
      {
        env: {
          HOME: home,
          USERPROFILE: home,
          PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
        },
        timeout: 10_000,
      },
    );
    return JSON.parse(stdout);
  };
  const archive = async (name: string) => {
    const directory = join(temporary, "archive source");
    await write(
      join(directory, "package", "package.json"),
      JSON.stringify({ name, version: "1.2.3" }),
    );
    const path = join(temporary, `${name}.tgz`);
    await execute(
      "tar",
      ["-czf", path, "-C", directory, "package/package.json"],
      { timeout: 10_000 },
    );
    return path;
  };
  return { installed, home, state, run, archive, bin };
};

it.runIf(supported)(
  "uses the bundled REA with the current Node for diagnostics and owned npm registrations",
  async () => {
    const { installed, home, run, bin } = await npmFixture();
    const research = join(installed, "research");
    const launcher = join(research, "scripts", "rea.mjs");
    const skill = join(research, "skills", "reverse-engineer-anything");
    await write(join(research, "package.json"), '{"name":"rea-agents"}');
    await write(launcher, "// bundled REA");
    await write(join(research, "dist", "mcp", "main.js"), "// built");
    await write(join(skill, "SKILL.md"), "research");
    await write(join(installed, "skills", "invent-anything", "SKILL.md"), "IA");
    await symlink(process.execPath, join(bin, "rea"));
    const doctor = await run(`life.lifecycleDoctor(async (runner, args) =>
      JSON.stringify({ healthy: true, server: { runner, args } }), { checkMcp:true })`);
    expect(doctor).toMatchObject({
      healthy: true,
      providers: { rea: launcher },
      servers: {
        rea: {
          server: {
            runner: process.execPath,
            args: [launcher, "mcp", "doctor", "--json"],
          },
        },
      },
    });
    const setup = await run(
      'life.lifecycleSetup({ hosts:"claude", apply:true }, command)',
    );
    expect(setup.connections.rea).toEqual({
      command: process.execPath,
      args: [launcher, "mcp"],
      skill,
    });
    const link = join(home, ".claude", "skills", "reverse-engineer-anything");
    await expect(readlink(link)).resolves.toBe(skill);
    await unlink(launcher);
    await unlink(join(skill, "SKILL.md"));
    await expect(run("life.lifecycleProviders()")).resolves.toMatchObject({
      rea: null,
    });
    await expect(
      run("life.lifecycleDoctor(command, { checkMcp:true })"),
    ).resolves.toMatchObject({
      healthy: false,
      servers: { rea: { healthy: false } },
    });
    await expect(
      run('life.lifecycleSetup({ hosts:"claude", apply:true }, command)'),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("missing its bundled REA"),
    });
    await expect(
      run('life.lifecycleSetup({ clients:"vscode", apply:false }, command)'),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("missing its bundled REA"),
    });
    await run("life.lifecycleUninstall({ apply:true }, command)");
    await expect(readlink(link)).rejects.toMatchObject({ code: "ENOENT" });
    const config = JSON.parse(
      await readFile(join(home, ".claude.json"), "utf8"),
    );
    expect(config.mcpServers?.rea).toBeUndefined();
  },
);

it.runIf(supported)(
  "checks the installed research command after npm updates and rejects a broken bundled server",
  async () => {
    const { run, installed, archive } = await npmFixture();
    const path = await archive("ia-agents");
    const options = `{ archive:${JSON.stringify(path)}, apply:true }`;
    const launcher = join(installed, "scripts", "ia.mjs");
    const probe = (healthy: boolean) =>
      `life.lifecycleUpdate(${options}, async (runner, args) => {
        if (runner !== process.execPath || args[1] !== "research") return command(runner, args);
        return JSON.stringify({ healthy: ${healthy}, server: { name: "rea", args } });
      })`;
    await write(
      join(installed, "research", "package.json"),
      '{"name":"rea-agents"}',
    );
    await expect(run(probe(false))).rejects.toMatchObject({
      stderr: expect.stringContaining("research MCP check"),
    });
    await unlink(join(installed, "research", "package.json"));
    await write(
      join(installed, "package.json"),
      '{"files":["research/package.json"]}',
    );
    await expect(run(probe(false))).rejects.toMatchObject({
      stderr: expect.stringContaining("research MCP check"),
    });
    await write(
      join(installed, "research", "scripts", "rea.mjs"),
      "// restored",
    );
    await expect(run(probe(true))).resolves.toMatchObject({
      server: { healthy: true },
      research: {
        healthy: true,
        server: { args: [launcher, "research", "mcp", "doctor", "--json"] },
      },
    });
  },
);

it.runIf(supported)(
  "validates archive package identity before invoking npm and checks the updated MCP version",
  async () => {
    const { run, archive, state } = await npmFixture();
    const invalid = await archive("different-package");
    await expect(
      run(
        `life.lifecycleUpdate({ archive:${JSON.stringify(invalid)}, apply:true }, command)`,
      ),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("must declare ia-agents"),
    });
    await expect(readFile(state)).rejects.toMatchObject({ code: "ENOENT" });

    const valid = await archive("ia-agents");
    const request = `life.lifecycleUpdate({ archive:${JSON.stringify(valid)}, apply:true }, command)`;
    await expect(run(request, { version: "2.0.0" })).rejects.toMatchObject({
      stderr: expect.stringContaining("expected IA package version 1.2.3"),
    });
    await expect(run(request)).resolves.toMatchObject({
      version: "1.2.3",
      server: { healthy: true },
    });
    expect(
      (await readFile(state, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    ).toEqual([
      ["install", "--global", valid],
      ["install", "--global", valid],
    ]);
  },
);

it.runIf(supported)(
  "restores npm-owned client settings and skill links when npm uninstall fails",
  async () => {
    const { run, home, installed } = await npmFixture();
    const settings = join(home, ".claude.json");
    const launcher = join(installed, "scripts", "ia.mjs");
    const content = JSON.stringify({
      preferences: { preserved: true },
      mcpServers: {
        ia: {
          type: "stdio",
          command: process.execPath,
          args: [launcher, "mcp"],
        },
        rea: { type: "stdio", command: "independent-rea", args: ["mcp"] },
      },
    });
    await write(settings, content);
    const skill = join(home, ".claude", "skills", "invent-anything");
    const target = join(installed, "skills", "invent-anything");
    await mkdir(dirname(skill), { recursive: true });
    await symlink(target, skill);
    const request = "life.lifecycleUninstall({ apply:true }, command)";
    await expect(run(request, { failUninstall: true })).rejects.toMatchObject({
      stderr: expect.stringContaining("intentional npm failure"),
    });
    expect(await readFile(settings, "utf8")).toBe(content);
    expect(await readlink(skill)).toBe(target);
    await expect(run(request)).resolves.toMatchObject({
      output: "npm fixture",
    });
    expect(JSON.parse(await readFile(settings, "utf8")).mcpServers).toEqual({
      rea: { type: "stdio", command: "independent-rea", args: ["mcp"] },
    });
  },
);

it.runIf(supported)(
  "does not escalate approved registration into installation if the active release disappears",
  async () => {
    const { run, release, current, home } = await fixture();
    await release("build-active", true);
    const request = '{ hosts:"codex", local:false, noPath:true }';
    await expect(
      run(`(async () => {
    const options = ${request};
    const plan = await life.lifecycleSetup({ ...options, apply:false }, uncalled);
    if (plan.installer !== null) throw new Error("wrong preview");
    const { unlink } = await import("node:fs/promises");
    await unlink(${JSON.stringify(current)});
    return life.lifecycleSetup({ ...options, apply:true }, uncalled, plan);
  })()`),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("The setup plan changed after approval"),
    });
    await expect(readdir(join(home, ".codex"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  },
);

it.runIf(supported)(
  "requires approval again when the edited host bytes change while waiting",
  async () => {
    const { run, release, home } = await fixture();
    await release("build-active", true);
    const path = join(home, ".codex", "config.toml");
    await write(path, 'model = "before"\n');
    const changed = 'model = "changed"\n';
    await expect(
      run(`(async () => {
    const options = { hosts:"codex", local:false, noPath:true };
    const plan = await life.lifecycleSetup({ ...options, apply:false }, uncalled);
    const { writeFile } = await import("node:fs/promises");
    await writeFile(${JSON.stringify(path)}, ${JSON.stringify(changed)});
    return life.lifecycleSetup({ ...options, apply:true }, uncalled, plan);
  })()`),
    ).rejects.toMatchObject({
      stderr: expect.stringContaining("The setup plan changed after approval"),
    });
    expect(await readFile(path, "utf8")).toBe(changed);
    expect(await readdir(dirname(path))).toEqual(["config.toml"]);
  },
);

it.runIf(supported)(
  "applies unchanged approved registration without invoking the installer",
  async () => {
    const { run, release, home } = await fixture();
    await release("build-active", true);
    await expect(
      run(`(async () => {
    const options = { hosts:"codex", local:false, noPath:true };
    const plan = await life.lifecycleSetup({ ...options, apply:false }, uncalled);
    return life.lifecycleSetup({ ...options, apply:true }, uncalled, plan);
  })()`),
    ).resolves.toMatchObject({ mode: "applied", installer: null });
    expect(
      await readFile(join(home, ".codex", "config.toml"), "utf8"),
    ).toContain("[mcp_servers.ia]");
  },
);
