import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Cli } from "incur";
import { pino } from "pino";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerInventionImageCommand } from "../../../src/cli/inventionImageCommand.js";
import { readCpio } from "../../../src/domain/invention/inventionCpioRead.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/** A fake compiler: it copies its first source to the path after -o. */
const COPYING_CC = String.raw`#!${process.execPath}
const fs = require("node:fs");
const argv = process.argv.slice(2);
fs.copyFileSync(argv[argv.indexOf("-o") + 2], argv[argv.indexOf("-o") + 1]);
`;

const MANIFEST = "tests/boot_sh.image";
const ONE_FILE = "file /etc/motd data/motd.txt\n";

/** A workspace with one user program, one data file, the fake compiler and a manifest of `text`. */
const site = async (text: string) => {
  const dir = await createTestTempDirectory("rea-image-command-");
  for (const folder of ["user", "data", "tests"])
    await mkdir(join(dir, folder));
  await writeFile(join(dir, "user", "init.c"), "int main(void) {}\n");
  await writeFile(join(dir, "data", "motd.txt"), "hello\n");
  await writeFile(join(dir, MANIFEST), text);
  // The .cjs name keeps the script CommonJS wherever the temp folder is.
  const cc = join(dir, "cc-fake.cjs");
  await writeFile(cc, COPYING_CC, { mode: 0o755 });
  return { dir, cc, archive: join(dir, "out", "a.cpio") };
};

/** The options of a call in the workspace: its manifest, its archive, and the folder both are relative to. */
const paths = (dir: string): string[] => [
  "--manifest",
  MANIFEST,
  "--out",
  "out/a.cpio",
  "--cwd",
  dir,
];

/** Serve one `invention-image` call in this process; `printed` is what the command wrote to stdout. */
const serve = async (argv: readonly string[]) => {
  const cli = Cli.create("rea-image", { version: "0", sync: false });
  registerInventionImageCommand(cli, pino({ level: "silent" }));
  const printed: string[] = [];
  const spy = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((text) => (printed.push(String(text)), true));
  let stdout = "";
  let exitCode = 0;
  try {
    await cli.serve(["invention-image", ...argv, "--json"], {
      env: {},
      exit: (code) => {
        exitCode = code;
      },
      stdout: (text) => {
        stdout += text;
      },
    });
  } finally {
    spy.mockRestore();
  }
  exitCode ||= Number(process.exitCode ?? 0);
  return { exitCode, stdout, printed: printed.join("") };
};

// cli-boundary files share a worker: a failed command in an earlier file leaves process.exitCode set.
beforeEach(() => {
  process.exitCode = undefined;
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("invention-image command", () => {
  it.skipIf(process.platform === "win32")(
    "prints the image ok line, writes the archive and exits 0 (skipped on Windows, where the fake compiler, a script, is no program)",
    async () => {
      const { dir, cc, archive } = await site(
        `program /bin/init user/init.c\n${ONE_FILE}`,
      );
      const result = await serve([...paths(dir), "--cc", cc]);
      expect(result.printed).toMatch(
        /^image ok: 2 entries, 1024 bytes, sha256 [0-9a-f]{64}\n$/u,
      );
      expect(result.exitCode).toBe(0);
      const records = readCpio(await readFile(archive));
      if (!records.ok) throw new Error(records.error);
      expect(records.value.map(({ name }) => name)).toEqual([
        "bin",
        "bin/init",
        "etc",
        "etc/motd",
      ]);
      // The linked program stays in the default work folder, under the working directory.
      expect(existsSync(join(dir, "build/img/program-1.elf"))).toBe(true);
    },
  );

  it("takes a work folder and a time limit, and packs a manifest that needs no compiler", async () => {
    const { dir, archive } = await site(ONE_FILE);
    const limits = ["--work-dir", "scratch", "--timeout-ms", "5000"];
    const result = await serve([...paths(dir), ...limits]);
    expect(result.printed).toMatch(/^image ok: 1 entries, 512 bytes, /u);
    expect(result.exitCode).toBe(0);
    expect(existsSync(archive)).toBe(true);
    expect(existsSync(join(dir, "scratch"))).toBe(true);
  });

  it("prints the image failed line of a bad manifest, writes no archive and exits 1", async () => {
    const { dir, archive } = await site("file etc/motd data/motd.txt\n");
    const result = await serve(paths(dir));
    expect(result.printed).toBe(
      `image failed: ${MANIFEST}:1: the guest path "etc/motd" must start with one slash\n`,
    );
    expect(result.exitCode).toBe(1);
    expect(existsSync(archive)).toBe(false);
  });

  it("exits 1 when the manifest cannot be read", async () => {
    const { dir } = await site(ONE_FILE);
    const missing = ["--manifest", "tests/none.image"];
    const result = await serve([...missing, "--out", "a.cpio", "--cwd", dir]);
    expect(result.printed).toMatch(
      /^image failed: cannot read the manifest tests\/none\.image: .*\n$/u,
    );
    expect(result.exitCode).toBe(1);
  });

  it("refuses a call without a manifest, and a time limit that is not decimal", async () => {
    const { dir, archive } = await site(ONE_FILE);
    const bare = await serve(["--out", "out/a.cpio", "--cwd", dir]);
    expect(bare.stdout).toContain("VALIDATION_ERROR");
    expect(bare.printed).toBe("");
    const hex = await serve([...paths(dir), "--timeout-ms", "0x10"]);
    expect(hex.stdout).toContain("VALIDATION_ERROR");
    expect(hex.printed).toBe("");
    expect(existsSync(archive)).toBe(false);
  });
});
