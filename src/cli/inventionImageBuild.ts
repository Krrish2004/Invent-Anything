import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import {
  CPIO_MAX_DATA_BYTES,
  cpioArchive,
  type CpioEntry,
} from "../domain/invention/inventionCpio.js";
import {
  parseImageManifest,
  programArgv,
  type ImageManifest,
} from "../domain/invention/inventionImageManifest.js";
import { err, ok, type Result } from "../domain/result.js";
import { runCompiler } from "./inventionImageBuildCompiler.js";

/** The file side of `invention-image`: compile the programs of a manifest, read its files, write the archive. */

const CANCELLED = "the image build was cancelled";
const TOO_MUCH_DATA = `the image holds more than ${CPIO_MAX_DATA_BYTES} bytes of data`;

/** One `invention-image` call. A relative path is read from `cwd`, where the compiler runs too. */
export interface ImageBuildOptions {
  /** The manifest, such as tests/boot_x.image. */
  readonly manifest: string;
  /** Where the archive is written. */
  readonly out: string;
  /** Where the linked programs go, each as program-<manifest line>.elf. */
  readonly workDir: string;
  /** The compiler, which links too. */
  readonly cc: string;
  /** The time limit of one compiler run, in milliseconds. */
  readonly timeoutMs: number;
  /** The folder every path is resolved against; the current directory when left out. */
  readonly cwd?: string | undefined;
  /** Stops the compiler when aborted. */
  readonly signal?: AbortSignal | undefined;
}

/** A call, and the folder its paths are resolved against as an absolute path. */
interface Site {
  readonly options: ImageBuildOptions;
  readonly cwd: string;
}

/** The value of a file system step, or `<what>: <why it failed>`. */
const attempt = async <Value>(
  what: string,
  step: () => Promise<Value>,
): Promise<Result<Value, string>> => {
  try {
    return ok(await step());
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return err(`${what}: ${reason}`);
  }
};

/** The bytes of a regular file of at most 64 MiB, or `<what>: <why not>`. */
const readBytes = (
  path: string,
  what: string,
): Promise<Result<Uint8Array, string>> =>
  attempt<Uint8Array>(what, async () => {
    const found = await stat(path);
    if (!found.isFile()) throw new Error("it is not a regular file");
    const large = `it holds ${found.size} bytes, more than the ${CPIO_MAX_DATA_BYTES} a file of an image may have`;
    if (found.size > CPIO_MAX_DATA_BYTES) throw new Error(large);
    return readFile(path);
  });

/** What the compiler said, without empty lines. */
const wordsOf = (stderr: string): string[] =>
  stderr
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "");

/** Compile and link one program of the manifest; its bytes, or the lines of the failure. */
const compileProgram = async (
  site: Site,
  manifest: ImageManifest,
  program: ImageManifest["programs"][number],
): Promise<Result<Uint8Array, string>> => {
  const { cwd } = site;
  const { cc, manifest: file, signal, timeoutMs, workDir } = site.options;
  if (signal?.aborted) return err(CANCELLED);
  const where = `${file}:${program.line}`;
  const out = join(workDir, `program-${program.line}.elf`);
  const path = resolve(cwd, out);
  // A program an earlier run left must not be packed when the compiler writes none.
  const stale = `${where}: cannot remove the old ${out}`;
  const cleared = await attempt(stale, () => rm(path, { force: true }));
  if (!cleared.ok) return cleared;
  const args = programArgv(manifest, program, out);
  const run = await runCompiler({ cc, args, cwd, timeoutMs, signal });
  if (!run.ok) return run;
  const { status, stopped, stderr } = run.value;
  if (stopped === "cancel") return err(CANCELLED);
  const limit = `${where}: the compiler ran past the time limit of ${timeoutMs} ms`;
  if (stopped === "time") return err([limit, ...wordsOf(stderr)].join("\n"));
  const failure = `${where}: the program does not compile`;
  if (status !== 0) return err([failure, ...wordsOf(stderr)].join("\n"));
  return readBytes(path, `${where}: the compiler left no program at ${out}`);
};

/** The entries of the image, the programs first, each compiled or read in manifest order. */
const entriesOf = async (
  site: Site,
  manifest: ImageManifest,
): Promise<Result<CpioEntry[], string>> => {
  const pending = [
    ...manifest.programs.map((program) => ({
      name: program.guest,
      executable: true,
      read: () => compileProgram(site, manifest, program),
    })),
    ...manifest.files.map((file) => ({
      name: file.guest,
      executable: false,
      read: () => {
        const where = `${site.options.manifest}:${file.line}`;
        const what = `${where}: cannot read ${file.path}`;
        return readBytes(resolve(site.cwd, file.path), what);
      },
    })),
  ];
  const entries: CpioEntry[] = [];
  // An archive takes 64 MiB of data: the build stops at the entry that passes it.
  let room = CPIO_MAX_DATA_BYTES;
  for (const { name, executable, read } of pending) {
    const data = await read();
    if (!data.ok) return data;
    room -= data.value.length;
    if (room < 0) return err(TOO_MUCH_DATA);
    entries.push({ name, data: data.value, executable });
  }
  return ok(entries);
};

/** Write the archive beside its place and rename it there, so no reader sees half an archive. */
const writeArchive = async (
  path: string,
  archive: Uint8Array,
  name: string,
): Promise<Result<void, string>> => {
  const partial = `${path}.${process.pid}.tmp`;
  const failure = `cannot write the archive ${name}`;
  const written = await attempt(failure, async () => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(partial, archive);
    await rename(partial, path);
  });
  if (!written.ok) await rm(partial, { force: true }).catch(() => undefined);
  return written;
};

/** The `image ok:` line of a build, or the reason of its failure in one line or several. */
const build = async (site: Site): Promise<Result<string, string>> => {
  const { cwd } = site;
  const { manifest: file, out, workDir } = site.options;
  const outPath = resolve(cwd, out);
  const manifestPath = resolve(cwd, file);
  if (outPath === manifestPath)
    return err(`--out names the manifest itself: ${out}`);
  // A failed build leaves no archive: an old one must not be booted in its place.
  const stale = `cannot remove the old archive ${out}`;
  const cleared = await attempt(stale, () => rm(outPath, { force: true }));
  if (!cleared.ok) return cleared;
  const unread = `cannot read the manifest ${file}`;
  const text = await attempt(unread, () => readFile(manifestPath, "utf8"));
  if (!text.ok) return text;
  const manifest = parseImageManifest(text.value, file);
  if (!manifest.ok) return manifest;
  const unmade = `cannot make the work folder ${workDir}`;
  const work = resolve(cwd, workDir);
  const made = await attempt(unmade, () => mkdir(work, { recursive: true }));
  if (!made.ok) return made;
  const entries = await entriesOf(site, manifest.value);
  if (!entries.ok) return entries;
  const archive = cpioArchive(entries.value);
  if (!archive.ok) return archive;
  const written = await writeArchive(outPath, archive.value, out);
  if (!written.ok) return written;
  const digest = createHash("sha256").update(archive.value).digest("hex");
  const size = `${entries.value.length} entries, ${archive.value.length} bytes`;
  return ok(`image ok: ${size}, sha256 ${digest}`);
};

/**
 * Build the guest image of one manifest: the text to print, and whether it worked. Every path is
 * resolved against `cwd` (the current directory when left out), where the compiler runs too. Each
 * program is compiled and linked by one run of `options.cc` with the arguments of `programArgv`,
 * in manifest order, into `<workDir>/program-<line>.elf`; each file is read (at most 64 MiB); the
 * archive (`cpioArchive`, the programs executable) is written to `out` through a temporary file
 * and a rename. The text is `image ok: <n> entries, <bytes> bytes, sha256 <hex>`, or lines that
 * each start with `image failed: `: the reason (with `<file>:<line>: ` when a manifest line is at
 * fault), then what the compiler printed last. An old archive at `out` is removed first, so a
 * failed build leaves none. Rejects only when Node refuses the compiler command outright.
 */
export const buildGuestImage = async (
  options: ImageBuildOptions,
): Promise<{ readonly text: string; readonly ok: boolean }> => {
  const cwd = resolve(options.cwd ?? process.cwd());
  const built = await build({ options, cwd });
  if (built.ok) return { text: built.value, ok: true };
  const lines = built.error.split("\n");
  const text = lines.map((line) => `image failed: ${line}`).join("\n");
  return { text, ok: false };
};
