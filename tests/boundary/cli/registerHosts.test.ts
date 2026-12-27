import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  readlink,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { parse as parseToml } from "smol-toml";
import { expect, it } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const execute = promisify(execFile);
const script = fileURLToPath(
  new URL("../../../scripts/register-hosts.mjs", import.meta.url),
);
const nodeModules = fileURLToPath(
  new URL("../../../node_modules", import.meta.url),
);
const linkType = process.platform === "win32" ? "junction" : "dir";
const launcher = (name: string) =>
  process.platform === "win32" ? `${name}.cmd` : name;

const connection = (release: string, name: string) =>
  process.platform === "win32"
    ? {
        command: join(release, "bin", "runtime", "node.exe"),
        args: [join(release, name, "scripts", `${name}.mjs`), "mcp"],
      }
    : { command: join(release, "bin", name), args: ["mcp"] };

const write = async (path: string, text: string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
};

const makeRelease = async (release: string) => {
  await write(join(release, "bin", launcher("ia")), "# IA wrapper fixture\n");
  await write(join(release, "bin", launcher("rea")), "# REA wrapper fixture\n");
  if (process.platform === "win32")
    await symlink(
      dirname(process.execPath),
      join(release, "bin", "runtime"),
      "junction",
    );
  await write(join(release, "ia", "scripts", "ia.mjs"), "// IA fixture\n");
  await write(join(release, "rea", "scripts", "rea.mjs"), "// REA fixture\n");
  await write(
    join(release, "ia", "skills", "invent-anything", "SKILL.md"),
    "# IA fixture\n",
  );
  await write(
    join(release, "rea", "skills", "reverse-engineer-anything", "SKILL.md"),
    "# REA fixture\n",
  );
};

const stage = async (release: string) => {
  await makeRelease(release);
  const entry = join(release, "ia", "scripts", "register-hosts.mjs");
  await copyFile(script, entry);
  const library = join(dirname(entry), "lib");
  await mkdir(library);
  for (const file of ["hostClients.mjs", "installationLifecycle.mjs"]) {
    await copyFile(
      new URL(`../../../scripts/lib/${file}`, import.meta.url),
      join(library, file),
    );
  }
  await symlink(nodeModules, join(release, "ia", "node_modules"), linkType);
  return entry;
};

const fixture = async () => {
  const temporary = await createTestTempDirectory("ia-host-registration-");
  const home = join(temporary, "temporary home");
  const release = join(temporary, "release root", "current");
  await mkdir(home);
  return { home, release, temporary };
};

const run = (
  home: string,
  release: string,
  hosts: string,
  options: {
    entry?: string;
    activation?: string;
    environment?: Pick<NodeJS.ProcessEnv, "CODEX_HOME" | "CLAUDE_CONFIG_DIR">;
  } = {},
) => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
  };
  delete env.CODEX_HOME;
  delete env.CLAUDE_CONFIG_DIR;
  return execute(
    process.execPath,
    [
      options.entry ?? script,
      ...(options.activation ? ["--activate", options.activation] : []),
      release,
      hosts,
    ],
    { env: { ...env, ...options.environment }, timeout: 10_000 },
  );
};

const parseJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, "utf8"));

const backupsOf = async (path: string) =>
  (await readdir(dirname(path))).filter((entry) =>
    entry.includes(".ia-backup-"),
  );

it("adds both servers and both skills to both hosts, preserves user settings and is idempotent", async () => {
  const { home, release } = await fixture();
  await makeRelease(release);
  const codex = join(home, ".codex", "config.toml");
  const claude = join(home, ".claude.json");
  const originalCodex =
    '# keep this comment\nmodel = "selected"\n\n[mcp_servers.other]\ncommand = "other"\n';
  const originalClaude =
    '{\n  "unrelated": {"theme": "dark"},\n  "mcpServers": {"other": {"command": "other"}}\n}\n';
  await write(codex, originalCodex);
  await write(claude, originalClaude);
  await run(home, release, "both");

  const expected = Object.fromEntries(
    ["ia", "rea"].map((name) => [name, connection(release, name)]),
  );
  const codexText = await readFile(codex, "utf8");
  const claudeText = await readFile(claude, "utf8");
  expect(codexText.startsWith(originalCodex)).toBe(true);
  expect(parseToml(codexText)).toEqual({
    model: "selected",
    mcp_servers: { other: { command: "other" }, ...expected },
  });
  expect(await parseJson(claude)).toMatchObject({
    unrelated: { theme: "dark" },
    mcpServers: { other: { command: "other" }, ...expected },
  });
  for (const directory of [
    join(home, ".agents", "skills"),
    join(home, ".claude", "skills"),
  ]) {
    expect(await readlink(join(directory, "invent-anything"))).toBe(
      join(release, "ia", "skills", "invent-anything"),
    );
    expect(await readlink(join(directory, "reverse-engineer-anything"))).toBe(
      join(release, "rea", "skills", "reverse-engineer-anything"),
    );
  }
  const codexBackups = await backupsOf(codex);
  const claudeBackups = await backupsOf(claude);
  expect(codexBackups).toHaveLength(1);
  expect(claudeBackups).toHaveLength(1);
  expect(await readFile(join(dirname(codex), codexBackups[0]!), "utf8")).toBe(
    originalCodex,
  );
  expect(await readFile(join(dirname(claude), claudeBackups[0]!), "utf8")).toBe(
    originalClaude,
  );
  await run(home, release, "both");
  expect(await backupsOf(codex)).toEqual(codexBackups);
  expect(await backupsOf(claude)).toEqual(claudeBackups);
  expect(await readFile(codex, "utf8")).toBe(codexText);
  expect(await readFile(claude, "utf8")).toBe(claudeText);
});

it.each(["codex", "claude"] as const)(
  "registers only the selected %s host",
  async (host) => {
    const { home, release } = await fixture();
    await makeRelease(release);
    await run(home, release, host);
    const selected = host === "codex" ? ".codex" : ".claude.json";
    const skipped = host === "codex" ? ".claude.json" : ".codex";
    expect(await stat(join(home, selected))).toBeDefined();
    await expect(stat(join(home, skipped))).rejects.toMatchObject({
      code: "ENOENT",
    });
  },
);

it("uses overridden host config directories and keeps Codex skills in the shared directory", async () => {
  const { home, release, temporary } = await fixture();
  await makeRelease(release);
  const codex = join(temporary, "custom codex");
  const claude = join(temporary, "custom claude");
  const options = {
    environment: { CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude },
  };
  await run(home, release, "both", options);

  const entries = {
    ia: connection(release, "ia"),
    rea: connection(release, "rea"),
  };
  expect(
    parseToml(await readFile(join(codex, "config.toml"), "utf8")),
  ).toMatchObject({ mcp_servers: entries });
  expect(await parseJson(join(claude, ".claude.json"))).toMatchObject({
    mcpServers: entries,
  });
  for (const directory of [
    join(home, ".agents", "skills"),
    join(claude, "skills"),
  ]) {
    expect(await readlink(join(directory, "invent-anything"))).toBe(
      join(release, "ia", "skills", "invent-anything"),
    );
    expect(await readlink(join(directory, "reverse-engineer-anything"))).toBe(
      join(release, "rea", "skills", "reverse-engineer-anything"),
    );
  }
  expect(await readdir(home)).toEqual([".agents"]);
  expect(await readdir(codex)).toEqual(["config.toml"]);
});

it("leaves the home alone for none and rejects relative release roots", async () => {
  const { home, release } = await fixture();
  await run(home, release, "none");
  await expect(run(home, "relative release", "codex")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("absolute release root"),
  });
  expect(await readdir(home)).toEqual([]);
});

it("refuses a conflicting host entry before writing or exposing skills", async () => {
  const { home, release } = await fixture();
  await makeRelease(release);
  const claude = join(home, ".claude.json");
  const original =
    '{"mcpServers":{"rea":{"command":"other-rea","args":["mcp"]}}}\n';
  await write(claude, original);
  await expect(run(home, release, "both")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("rea MCP entry"),
  });
  expect(await readdir(home)).toEqual([".claude.json"]);
  expect(await readFile(claude, "utf8")).toBe(original);
});

it("preserves a conflicting pre-existing skill location", async () => {
  const { home, release } = await fixture();
  await makeRelease(release);
  const skill = join(home, ".agents", "skills", "invent-anything", "SKILL.md");
  await write(skill, "user-managed skill\n");
  await expect(run(home, release, "codex")).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("existing skill"),
  });
  expect(await readFile(skill, "utf8")).toBe("user-managed skill\n");
  await expect(stat(join(home, ".codex"))).rejects.toMatchObject({
    code: "ENOENT",
  });
});

it("uses the supplied stable link before activation while validating the staged files", async () => {
  const { home, release, temporary } = await fixture();
  const staged = join(temporary, "release root", "staged version");
  const entry = await stage(staged);
  const missingWrapper = join(staged, "bin", launcher("rea"));
  await unlink(missingWrapper);
  await expect(run(home, release, "claude", { entry })).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining(missingWrapper),
  });
  expect(await readdir(home)).toEqual([]);
  await write(missingWrapper, "# REA wrapper fixture\n");
  await run(home, release, "claude", { entry });
  const skill = join(home, ".claude", "skills", "invent-anything");
  expect(await readlink(skill)).toBe(
    join(release, "ia", "skills", "invent-anything"),
  );
  await expect(stat(skill)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await parseJson(join(home, ".claude.json"))).toMatchObject({
    mcpServers: {
      ia: connection(release, "ia"),
      rea: connection(release, "rea"),
    },
  });
  await symlink(staged, release, linkType);
  if (process.platform === "win32") {
    const command = connection(release, "ia").command;
    expect((await execute(command, ["--version"])).stdout.trim()).toBe(
      process.version,
    );
  }
  expect(await readFile(join(skill, "SKILL.md"), "utf8")).toBe(
    "# IA fixture\n",
  );
  await run(home, release, "claude", { entry });
  expect(await backupsOf(join(home, ".claude.json"))).toEqual([]);
});

it("restores host config and deletes only created skill links when activation fails", async () => {
  const { home } = await fixture();
  const root = join(home, ".local", "share", "invent-anything");
  const release = join(root, "current");
  const staged = join(root, "releases", "build-fixture");
  const entry = await stage(staged);
  await write(
    join(staged, ".ia-release"),
    `local ${"0".repeat(40)} ${process.execPath}\n`,
  );
  const foreignLauncher = join(home, ".local", "bin", launcher("rea"));
  await write(foreignLauncher, "user-owned\n");
  const claude = join(home, ".claude.json");
  const original = '{"theme":"dark"}\n';
  await write(claude, original);

  await expect(
    run(home, release, "both", { entry, activation: staged }),
  ).rejects.toMatchObject({
    code: 1,
    stderr: expect.stringContaining("is unmanaged"),
  });
  expect(await readFile(foreignLauncher, "utf8")).toBe("user-owned\n");
  expect(await readFile(claude, "utf8")).toBe(original);
  expect(await backupsOf(claude)).toHaveLength(1);
  await expect(stat(join(home, ".codex", "config.toml"))).rejects.toMatchObject(
    {
      code: "ENOENT",
    },
  );
  for (const directory of [
    join(home, ".agents", "skills"),
    join(home, ".claude", "skills"),
  ]) {
    expect(await readdir(directory)).toEqual([]);
  }
  expect(
    await readFile(
      join(staged, "ia", "skills", "invent-anything", "SKILL.md"),
      "utf8",
    ),
  ).toBe("# IA fixture\n");
});
