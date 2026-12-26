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
