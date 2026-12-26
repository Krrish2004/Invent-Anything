import { err, ok, type Result } from "../result.js";
import { CPIO_MAX_ENTRIES } from "./inventionCpio.js";
import {
  readImageLine,
  type ImageDraft,
  type ImageFile,
  type ImageProgram,
} from "./inventionImageManifestLines.js";

/** The manifest of a guest image, `tests/boot_<name>.image`: what `invention-image` compiles and packs for a boot test. */

/**
 * The compiler flags of a user program when the manifest has no `cflags` line. They are the flags
 * of the i386 kernel workspace (KCFLAGS of the kernel Makefile) with static linking, and with
 * `user/` and `src/` as include folders in place of the kernel's own. As in the kernel, a loop is
 * never turned into a call of memset or memcpy: a C library would call itself from its own.
 */
export const DEFAULT_USER_CFLAGS: readonly string[] = [
  "-m32",
  "-std=gnu11",
  "-ffreestanding",
  "-fno-pic",
  "-fno-stack-protector",
  "-fno-asynchronous-unwind-tables",
  "-fcf-protection=none",
  "-fno-tree-loop-distribute-patterns",
  "-nostdlib",
  "-static",
  "-O2",
  "-Wall",
  "-Wextra",
  "-Werror",
  "-Iuser",
  "-Isrc",
];

/** The linker script of a user program when the manifest has no `ldscript` line. */
const DEFAULT_LDSCRIPT = "user/user.ld";

/** A parsed image manifest. */
export interface ImageManifest {
  readonly programs: readonly ImageProgram[];
  readonly files: readonly ImageFile[];
  /** The compiler flags of every program. */
  readonly cflags: readonly string[];
  /** The linker script of every program, as a workspace path. */
  readonly ldscript: string;
}

/**
 * Parse the text of an image manifest, used as `tests/boot_<name>.image`: what the guest image of a
 * boot test holds. One entry per line; blank lines and lines starting with `#` are ignored. Words
 * are split at white space, and there is no quoting:
 *
 *     program <guest path> <source> [<source> ...]   the sources (.c, .S or .s) are compiled and
 *                                                    linked into one static program
 *     file <guest path> <workspace path>             the file is copied as it is
 *     cflags <word> [<word> ...]                     at most once: the compiler flags, in place of
 *                                                    DEFAULT_USER_CFLAGS
 *     ldscript <path>                                at most once: the linker script (default
 *                                                    user/user.ld)
 *
 * A guest path starts with one slash and is stored without it; it must be a name the archive takes
 * (`cpioNameProblem`), may be given once, and cannot be a file and a folder at once. Every other
 * path is relative to the workspace and has no `..` segment. `file` is the name the manifest is
 * reported under: an error reads `file:line: message` and names the first bad line. A manifest with
 * no program and no file is refused, and so is one with more entries than an archive takes.
 */
export const parseImageManifest = (
  text: string,
  file: string,
): Result<ImageManifest, string> => {
  const draft: ImageDraft = {
    programs: [],
    files: [],
    guests: new Map(),
    folders: new Map(),
  };
  for (const [index, raw] of text.split("\n").entries()) {
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) continue;
    const reason = readImageLine(content, index + 1, draft);
    if (reason !== null) return err(`${file}:${index + 1}: ${reason}`);
  }
  const entries = draft.programs.length + draft.files.length;
  if (entries === 0)
    return err(`${file}: no program and no file found: the image is empty`);
  if (entries > CPIO_MAX_ENTRIES)
    return err(
      `${file}: ${entries} entries are more than the ${CPIO_MAX_ENTRIES} an image takes`,
    );
  return ok({
    programs: draft.programs,
    files: draft.files,
    cflags: draft.cflags?.value ?? DEFAULT_USER_CFLAGS,
    ldscript: draft.ldscript?.value ?? DEFAULT_LDSCRIPT,
  });
};

/**
 * The compiler's arguments after its name for one program of a manifest: the flags, the linker
 * script, two linker options (no executable stack, and no build id, so the same sources give the
 * same bytes), the output and the sources. The compiler links too, so what is meant for the linker
 * goes through `-Wl`.
 */
export const programArgv = (
  manifest: ImageManifest,
  program: { readonly sources: readonly string[] },
  out: string,
): string[] => [
  ...manifest.cflags,
  `-Wl,-T,${manifest.ldscript}`,
  "-Wl,-z,noexecstack",
  "-Wl,--build-id=none",
  "-o",
  out,
  ...program.sources,
];
