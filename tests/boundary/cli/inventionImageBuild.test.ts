import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildGuestImage,
  type ImageBuildOptions,
} from "../../../src/cli/inventionImageBuild.js";
import { readCpio } from "../../../src/domain/invention/inventionCpioRead.js";
import { DEFAULT_USER_CFLAGS } from "../../../src/domain/invention/inventionImageManifest.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";

/**
 * A fake compiler: it copies its first source to the path after -o, and writes what it was given
 * (its arguments and its working directory) beside that path, as <out>.json.
 */
const COPYING_CC = String.raw`#!${process.execPath}
const fs = require("node:fs");
const argv = process.argv.slice(2);
const out = argv[argv.indexOf("-o") + 1];
const source = argv[argv.indexOf("-o") + 2];
fs.writeFileSync(out + ".json", JSON.stringify({ argv, cwd: process.cwd() }));
fs.copyFileSync(source, out);
`;
/** A fake compiler that fails as a compiler does: a diagnostic on stderr, an empty line, exit status 1. */
const FAILING_CC = String.raw`#!${process.execPath}
process.exitCode = 1;
process.stderr.write("user/init.c:1:1: error: unknown type name 'in'\n\n");
`;
/** A fake compiler that says nothing, writes nothing and exits with status 0. */
const SILENT_CC = `#!${process.execPath}\n`;
/** A fake compiler that does not finish by itself within a test. */
const SLOW_CC = String.raw`#!${process.execPath}
setTimeout(() => {}, 15000);
`;

const MANIFEST = "tests/boot_sh.image";
const SOURCE = "int main(void) { return 0; }\n";
const ONE_FILE = "file /etc/motd data/motd.txt\n";
const TWO_ENTRIES = `# the image of the shell test\nprogram /bin/init user/init.c\n${ONE_FILE}`;
const ARCHIVE = "build/img/sh.cpio";
/** Where the program of manifest line 2 is linked. */
const PROGRAM = join("build/img", "program-2.elf");
const CANCELLED = ["the image build was cancelled"];

/** A workspace with one user program, one data file, a manifest, and a compiler made of `script`. */
const site = async (script: string, manifest = TWO_ENTRIES) => {
  const dir = await createTestTempDirectory("rea-image-");
  const put = async (path: string, text: string): Promise<void> => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  await put("user/init.c", SOURCE);
  await put("data/motd.txt", "hello\n");
  await put(MANIFEST, manifest);
  // The .cjs name keeps the script CommonJS wherever the temp folder is, also inside an ES-module package.
  const cc = join(dir, "cc-fake.cjs");
  await writeFile(cc, script, { mode: 0o755 });
  const options = (
    extra: Partial<ImageBuildOptions> = {},
  ): ImageBuildOptions => ({
    manifest: MANIFEST,
    out: ARCHIVE,
    workDir: "build/img",
    cc,
    timeoutMs: 20_000,
    cwd: dir,
    ...extra,
  });
  return { dir, put, options, archive: join(dir, ARCHIVE) };
};

/** The lines of a failed build, each without its `image failed: ` prefix. */
const failure = async (options: ImageBuildOptions): Promise<string[]> => {
  const result = await buildGuestImage(options);
  expect(result.ok).toBe(false);
  const lines = result.text.split("\n");
  for (const line of lines) expect(line).toMatch(/^image failed: /u);
  return lines.map((line) => line.slice("image failed: ".length));
};

describe.skipIf(process.platform === "win32")(
  "buildGuestImage (skipped on Windows, where the fake compiler, a script, is no program)",
  () => {
    it("compiles the program, reads the file and writes an archive that reads back, the program executable", async () => {
      const { options, archive } = await site(COPYING_CC);
      const result = await buildGuestImage(options());
      const bytes = await readFile(archive);
      const digest = createHash("sha256").update(bytes).digest("hex");
      expect(result).toEqual({
        text: `image ok: 2 entries, 1024 bytes, sha256 ${digest}`,
        ok: true,
      });
      expect(bytes.length).toBe(1024);
      const records = readCpio(bytes);
      if (!records.ok) throw new Error(records.error);
      const decoder = new TextDecoder();
      const listed = records.value.map(({ name, mode, data }) => [
        name,
        mode.toString(8),
        decoder.decode(data),
      ]);
      expect(listed).toEqual([
        ["bin", "40755", ""],
        ["bin/init", "100755", SOURCE],
        ["etc", "40755", ""],
        ["etc/motd", "100644", "hello\n"],
      ]);
    });

    it("runs the compiler in cwd with the arguments of programArgv, into program-<line>.elf of the work folder", async () => {
      const { dir, options } = await site(COPYING_CC);
      expect((await buildGuestImage(options())).ok).toBe(true);
      const seen = await readFile(join(dir, `${PROGRAM}.json`), "utf8");
      expect(JSON.parse(seen)).toEqual({
        cwd: dir,
        argv: [
          ...DEFAULT_USER_CFLAGS,
          "-Wl,-T,user/user.ld",
          "-Wl,-z,noexecstack",
          "-Wl,--build-id=none",
          "-o",
          PROGRAM,
          "user/init.c",
        ],
      });
    });

    it("gives the same archive for the same input, and leaves no temporary file beside it", async () => {
      const { dir, options, archive } = await site(COPYING_CC);
      const first = await buildGuestImage(options());
      const again = await buildGuestImage(options({ out: "out/again.cpio" }));
      expect(first.ok).toBe(true);
      expect(again).toEqual(first);
      expect(await readdir(join(dir, "out"))).toEqual(["again.cpio"]);
      const second = await readFile(join(dir, "out", "again.cpio"));
      expect(second.equals(await readFile(archive))).toBe(true);
    });
  },
);

describe.skipIf(process.platform === "win32")(
  "buildGuestImage failures (skipped on Windows, where the fake compiler, a script, is no program)",
  () => {
    it("reports a program that does not compile with the compiler's words, and leaves no archive", async () => {
      const { options, archive, put } = await site(FAILING_CC);
      await put(ARCHIVE, "the archive of an earlier build");
      expect(await failure(options())).toEqual([
        `${MANIFEST}:2: the program does not compile`,
        "user/init.c:1:1: error: unknown type name 'in'",
      ]);
      expect(existsSync(archive)).toBe(false);
    });

    it("does not pack a program an earlier build left when the compiler writes none", async () => {
      const { options, archive, put } = await site(SILENT_CC);
      await put(PROGRAM, "the program of an earlier build");
      const [line, ...rest] = await failure(options());
      expect(line).toContain(
        `${MANIFEST}:2: the compiler left no program at ${PROGRAM}: `,
      );
      expect(rest).toEqual([]);
      expect(existsSync(archive)).toBe(false);
    });

    it("stops a compiler that runs past the time limit", async () => {
      const { options, archive } = await site(SLOW_CC);
      const lines = await failure(options({ timeoutMs: 300 }));
      expect(lines).toEqual([
        `${MANIFEST}:2: the compiler ran past the time limit of 300 ms`,
      ]);
      expect(existsSync(archive)).toBe(false);
    });

    it("stops when the command is cancelled during a compiler run", async () => {
      const { options } = await site(SLOW_CC);
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 200);
      const lines = await failure(options({ signal: controller.signal }));
      expect(lines).toEqual(CANCELLED);
    });

    it("starts no compiler when the command was cancelled before", async () => {
      const { dir, options } = await site(COPYING_CC);
      const controller = new AbortController();
      controller.abort();
      const lines = await failure(options({ signal: controller.signal }));
      expect(lines).toEqual(CANCELLED);
      expect(existsSync(join(dir, `${PROGRAM}.json`))).toBe(false);
    });

    it("says when the compiler cannot be started", async () => {
      const { dir, options } = await site(SILENT_CC);
      const cc = join(dir, "no-such-cc");
      const [line] = await failure(options({ cc }));
      expect(line).toContain(`cannot start the compiler ${cc}: `);
    });
  },
);

describe("buildGuestImage without a compiler run", () => {
  it("packs a manifest of files only", async () => {
    const { options, archive } = await site("", ONE_FILE);
    const result = await buildGuestImage(options());
    expect(result.text).toMatch(
      /^image ok: 1 entries, 512 bytes, sha256 [0-9a-f]{64}$/u,
    );
    expect(result.ok).toBe(true);
    expect(existsSync(archive)).toBe(true);
  });

  it("names the manifest line of a file that cannot be read", async () => {
    const manifest = `${ONE_FILE}file /etc/none data/none\n`;
    const { dir, options, archive } = await site("", manifest);
    const [line, ...rest] = await failure(options());
    expect(line).toContain(`${MANIFEST}:2: cannot read data/none: `);
    expect(rest).toEqual([]);
    expect(existsSync(archive)).toBe(false);
    await mkdir(join(dir, "data", "none"));
    expect(await failure(options())).toEqual([
      `${MANIFEST}:2: cannot read data/none: it is not a regular file`,
    ]);
  });

  it("prints the parse error of a bad manifest, starts nothing and makes no folder", async () => {
    const manifest =
      "program /bin/init user/init.c\nfile etc/motd data/motd.txt\n";
    const { dir, options } = await site("", manifest);
    expect(await buildGuestImage(options())).toEqual({
      text: `image failed: ${MANIFEST}:2: the guest path "etc/motd" must start with one slash`,
      ok: false,
    });
    expect(existsSync(join(dir, "build"))).toBe(false);
  });

  it("says when the manifest cannot be read, and refuses to write the archive over it", async () => {
    const { dir, options } = await site("");
    const [missing] = await failure(options({ manifest: "tests/none.image" }));
    expect(missing).toContain("cannot read the manifest tests/none.image: ");
    expect(await failure(options({ out: MANIFEST }))).toEqual([
      `--out names the manifest itself: ${MANIFEST}`,
    ]);
    expect(existsSync(join(dir, MANIFEST))).toBe(true);
  });

  it("resolves every path against cwd, and takes an absolute one as it is", async () => {
    const { dir, options } = await site("", "file /a data/motd.txt\n");
    const out = join(dir, "elsewhere", "a.cpio");
    const manifest = join(dir, MANIFEST);
    const result = await buildGuestImage(options({ out, manifest }));
    expect(result.ok).toBe(true);
    expect(existsSync(out)).toBe(true);
  });
});
