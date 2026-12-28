import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

const install = fileURLToPath(new URL("../../../install.sh", import.meta.url));
const execute = promisify(execFile);
const supported = process.platform === "linux" || process.platform === "darwin";

const fixture = async () => {
  const root = await createTestTempDirectory("ia-install-boundary-");
  const home = join(root, "temporary home");
  const guards = join(root, "blocked commands");
  await mkdir(home);
  await mkdir(guards);
  // Dry-run and preflight do not invoke these commands. Block builds and network
  // requests if a regression lets these cases progress to the install phase.
  for (const command of ["git", "npm", "tar", "curl"])
    await writeFile(
      join(guards, command),
      "#!/bin/sh\necho 'Unexpected install command' >&2\nexit 97\n",
      { mode: 0o700 },
    );
  const run = (...args: string[]) =>
    execute("bash", [install, ...args], {
      env: {
        HOME: home,
        SHELL: "/bin/bash",
        PATH: [guards, dirname(process.execPath), process.env.PATH ?? ""].join(
          delimiter,
        ),
      },
      timeout: 10_000,
    });
  return { home, run };
};

it.runIf(supported)(
  "previews a local install without writing to the home directory",
  async () => {
    const { home, run } = await fixture();
    const { stdout, stderr } = await run(
      "--local",
      "--dry-run",
      "--hosts",
      "both",
    );
    expect(stderr).toBe("");
    expect(stdout).toContain("Install IA (local) and build REA");
    expect(stdout).toContain(join(home, ".local", "share", "invent-anything"));
    expect(stdout).toContain("MCP servers and skills: both");
    expect(stdout).toContain("Preview only. No files written.");
    expect(await readdir(home)).toEqual([]);
  },
);

it.runIf(supported)(
  "rejects an invalid host selection before setup",
  async () => {
    const { home, run } = await fixture();
    await expect(
      run("--local", "--dry-run", "--hosts", "unknown"),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(
        "Choose both, codex, claude or none for --hosts.",
      ),
    });
    expect(await readdir(home)).toEqual([]);
  },
);

it.runIf(supported).each(["ia", "rea"])(
  "refuses to overwrite an unmanaged %s launcher",
  async (name) => {
    const { home, run } = await fixture();
    const bin = join(home, ".local", "bin");
    const launcher = join(bin, name);
    await mkdir(bin, { recursive: true });
    await writeFile(launcher, "user-managed launcher\n", { mode: 0o700 });
    await expect(run("--local", "--hosts", "none")).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(`Existing ${launcher} is unmanaged.`),
    });
    expect(await readFile(launcher, "utf8")).toBe("user-managed launcher\n");
    expect(await readdir(bin)).toEqual([name]);
    expect(await readdir(dirname(bin))).toEqual(["bin"]);
  },
);

it.runIf(supported)(
  "stages and checks a local pair, then activates only after client registration succeeds",
  async () => {
    const root = await createTestTempDirectory("ia-source-install-");
    const home = join(root, "fixture home");
    const guards = join(root, "isolated commands");
    await mkdir(home);
    await mkdir(guards);
    const nodeModules = fileURLToPath(
      new URL("../../../node_modules", import.meta.url),
    );
    await writeFile(
      join(guards, "git"),
      "#!/bin/sh\necho unexpected Git operation >&2\nexit 97\n",
      { mode: 0o700 },
    );
    await writeFile(
      join(guards, "npm"),
      `#!/bin/sh
set -eu
case "$1" in
  ci) test ! -e node_modules; ln -s "$IA_FIXTURE_NODE_MODULES" node_modules ;;
  run)
    test "$2" = build
    if [ -f scripts/ia.mjs ]; then
      test -f .codex-plugin/plugin.json
      test -f native/coverage/src/lib.rs
      test ! -d native/coverage/target
      test -f mcp.json
      test -f .claude/agents/ia-builder.md
      test -f docs/specs/invention/autonomous-delivery/spec.md
      test -f server.json
      test -d docs/guides/invention
      mkdir -p dist
      printf '%s\n' 'export function runEntrypoint() { console.log(JSON.stringify({ok:true,server:{name:"ia",version:"fixture"},tools:{observed:1}})); }' > dist/main.js
    else
      test -f scripts/rea.mjs
      test -f src/main.ts
      test -f native/windows/src/process_sample.cc
      test -f package-lock.json
      test -f turbo.json
      mkdir -p skills/reverse-engineer-anything
      cp .agents/skills/reverse-engineer-anything/SKILL.md skills/reverse-engineer-anything/
      printf '%s\n' 'console.log(JSON.stringify({healthy:true,server:{name:"rea",version:"fixture"},inventory:{tools:{observed:1}}}));' > scripts/rea.mjs
    fi
    ;;
  *) exit 97 ;;
esac
`,
      { mode: 0o700 },
    );
    const run = () =>
      execute("bash", [install, "--local", "--hosts", "codex", "--no-path"], {
        env: {
          HOME: home,
          PATH: [
            guards,
            dirname(process.execPath),
            process.env.PATH ?? "",
          ].join(delimiter),
          IA_FIXTURE_NODE_MODULES: nodeModules,
        },
        timeout: 10_000,
      });
    const codex = join(home, ".codex", "config.toml");
    await mkdir(dirname(codex));
    const conflict = '[mcp_servers.ia]\ncommand = "foreign"\n';
    await writeFile(codex, conflict);
    const releases = join(
      home,
      ".local",
      "share",
      "invent-anything",
      "releases",
    );
    await expect(run()).rejects.toMatchObject({
      stderr: expect.stringContaining("conflicts"),
    });
    expect(await readFile(codex, "utf8")).toBe(conflict);
    expect(await readdir(releases)).toEqual([]);
    expect(await readdir(join(home, ".local", "bin"))).toEqual([]);

    await writeFile(codex, 'model = "existing"\n');
    const { stdout } = await run();
    expect(stdout).toContain("ia fixture ready");
    expect(stdout).toContain("rea fixture ready");
    expect(stdout).toContain("Installed IA and REA.");
    expect(await readdir(join(home, ".local", "bin"))).toEqual(["ia", "rea"]);
    expect(await readFile(codex, "utf8")).toContain(
      join(dirname(releases), "current", "bin", "ia"),
    );
    expect(await readdir(releases)).toHaveLength(1);
    expect(
      await readFile(join(dirname(releases), "current", ".ia-release"), "utf8"),
    ).toBe(`local local ${process.execPath}\n`);
  },
);

it.runIf(supported)(
  "releases the install lock and discards the stage after an interrupted bundled REA dependency install",
  async () => {
    const root = await createTestTempDirectory("ia-source-stop-");
    const bin = join(root, "test-bin");
    await mkdir(bin);
    await writeFile(
      join(bin, "git"),
      `#!/bin/sh
set -eu
revision=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
if [ "$1" = ls-remote ]; then echo "$revision"; exit 0; fi
test "$1" = -C
test "$(basename "$2")" = ia
case "$3" in
  init) ;;
  fetch) test "$6" = https://github.com/Krrish2004/Invent-Anything.git ;;
  checkout) mkdir -p "$2/research/scripts"; touch "$2/research/scripts/rea.mjs" ;;
  rev-parse) echo "$revision" ;;
  *) exit 97 ;;
esac
`,
      { mode: 0o700 },
    );
    await writeFile(
      join(bin, "npm"),
      `#!/bin/sh
test "$(basename "$PWD")" = rea && test -f scripts/rea.mjs || exit 97
case "$1" in
  ci) kill -INT "$PPID"; exec sleep 15 ;;
  *) exit 97 ;;
esac
`,
      { mode: 0o700 },
    );
    const env = {
      HOME: root,
      PATH: [bin, dirname(process.execPath), process.env.PATH].join(delimiter),
    };
    await expect(
      execute(
        process.execPath,
        [join(dirname(install), "scripts/install-source.mjs")],
        { env, timeout: 10000 },
      ),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("interrupted"),
    });
    const managed = join(root, ".local", "share", "invent-anything");
    expect(await readdir(managed)).toEqual(["releases"]);
    expect(await readdir(join(managed, "releases"))).toEqual([]);
  },
);

it.runIf(supported)(
  "runs the public bootstrap from stdin, forwards flags and removes its checkout",
  async () => {
    const root = await createTestTempDirectory("ia-boot-");
    const home = join(root, "temporary home");
    const tmp = join(root, "temporary clones");
    await mkdir(home);
    await mkdir(tmp);
    await writeFile(
      join(root, "git"),
      `#!/bin/sh
set -eu
case "$1" in
 clone) mkdir -p scripts/lib; cp "$SOURCE/scripts/install-source.mjs" scripts/; cp "$SOURCE/scripts/lib/installationLifecycle.mjs" scripts/lib/ ;;
 rev-parse) echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ;;
 *) exit 97 ;;
esac
`,
      { mode: 0o700 },
    );
    const { stdout } = await execute(
      "sh",
      ["-c", 'node - --dry-run --hosts cursor < "$SOURCE/install.cjs"'],
      {
        env: {
          HOME: home,
          TMPDIR: tmp,
          SOURCE: dirname(install),
          PATH: [root, dirname(process.execPath), process.env.PATH].join(
            delimiter,
          ),
        },
        timeout: 10000,
      },
    );
    expect(stdout).toContain("Install IA (" + "a".repeat(40) + ")");
    expect(stdout).toContain("MCP servers and skills: cursor");
    expect(await readdir(tmp)).toEqual([]);
    expect(await readdir(home)).toEqual([]);
  },
);
