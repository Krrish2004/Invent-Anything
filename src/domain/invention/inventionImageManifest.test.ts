import { describe, expect, it } from "vitest";

import { CPIO_MAX_ENTRIES } from "./inventionCpio.js";
import {
  DEFAULT_USER_CFLAGS,
  parseImageManifest,
  programArgv,
  type ImageManifest,
} from "./inventionImageManifest.js";

const FILE = "tests/boot_sh.image";
const LINKER_OPTIONS = ["-Wl,-z,noexecstack", "-Wl,--build-id=none"];

const parsed = (text: string): ImageManifest => {
  const result = parseImageManifest(text, FILE);
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const refusal = (text: string): string => {
  const result = parseImageManifest(text, FILE);
  return result.ok ? "accepted" : result.error;
};

describe("parseImageManifest", () => {
  it("reads programs and files with their line numbers, and gives the default flags and linker script", () => {
    const text =
      "# the image of the shell test\n\nprogram /init user/crt0.S user/init.c\nfile /etc/motd data/motd.txt\nprogram /bin/sh user/crt0.S user/sh.c\n";
    expect(parsed(text)).toEqual({
      programs: [
        { guest: "init", sources: ["user/crt0.S", "user/init.c"], line: 3 },
        { guest: "bin/sh", sources: ["user/crt0.S", "user/sh.c"], line: 5 },
      ],
      files: [{ guest: "etc/motd", path: "data/motd.txt", line: 4 }],
      cflags: DEFAULT_USER_CFLAGS,
      ldscript: "user/user.ld",
    });
  });

  it("skips blank lines and comments, trims each line and takes CRLF line ends", () => {
    const text =
      "\r\n   # programs\r\n\tprogram /init  user/init.s \r\n#file /a b\r\n   \r\nfile /a\tb\r\n";
    const manifest = parsed(text);
    expect(manifest.programs).toEqual([
      { guest: "init", sources: ["user/init.s"], line: 3 },
    ]);
    expect(manifest.files).toEqual([{ guest: "a", path: "b", line: 6 }]);
  });

  it("takes a manifest without a last newline, and one with a byte order mark", () => {
    expect(parsed("file /a b").files).toHaveLength(1);
    const marked = `${String.fromCodePoint(0xfeff)}file /a b\n`;
    expect(parsed(marked).files).toEqual([{ guest: "a", path: "b", line: 1 }]);
  });

  it("takes a cflags line in place of the default flags, wherever it stands", () => {
    const text =
      "program /init user/init.c\ncflags -m64 -ffreestanding -nostdlib -static\nldscript user/user64.ld\n";
    const manifest = parsed(text);
    expect(manifest.cflags).toEqual([
      "-m64",
      "-ffreestanding",
      "-nostdlib",
      "-static",
    ]);
    expect(manifest.ldscript).toBe("user/user64.ld");
  });

  it("names the file and the line of the first refused line", () => {
    const text =
      "# an image\nprogram /init user/init.c\n\nfile etc/motd m\ncopy\n";
    expect(refusal(text)).toBe(
      `${FILE}:4: the guest path "etc/motd" must start with one slash`,
    );
    expect(refusal("file /a b\nfile /a c\n")).toBe(
      `${FILE}:2: the guest path "/a" is given twice (first on line 1)`,
    );
    expect(refusal("cflags -m32\n\ncflags -m64\nfile /a b\n")).toBe(
      `${FILE}:3: cflags is given twice (first on line 1)`,
    );
    expect(refusal("file /a b\r\nprogram /p p.txt\r\n")).toBe(
      `${FILE}:2: the source "p.txt" must end in .c, .S or .s`,
    );
  });

  it("refuses a manifest with no program and no file", () => {
    const empty = `${FILE}: no program and no file found: the image is empty`;
    expect(refusal("")).toBe(empty);
    expect(refusal("# nothing yet\n\n")).toBe(empty);
    expect(refusal("cflags -m32\nldscript user/user.ld\n")).toBe(empty);
  });

  it("refuses more entries than an archive takes", () => {
    const count = CPIO_MAX_ENTRIES + 1;
    const lines = Array.from({ length: count }, (_, i) => `file /f${i} b`);
    expect(refusal(lines.join("\n"))).toBe(
      `${FILE}: 4097 entries are more than the 4096 an image takes`,
    );
    expect(parsed(lines.slice(1).join("\n")).files).toHaveLength(4096);
  });
});

describe("DEFAULT_USER_CFLAGS", () => {
  it("is the flag set of the i386 kernel, static, with user and src as include folders", () => {
    expect(DEFAULT_USER_CFLAGS.join(" ")).toBe(
      "-m32 -std=gnu11 -ffreestanding -fno-pic -fno-stack-protector -fno-asynchronous-unwind-tables -fcf-protection=none -fno-tree-loop-distribute-patterns -nostdlib -static -O2 -Wall -Wextra -Werror -Iuser -Isrc",
    );
  });
});

describe("programArgv", () => {
  it("gives the default flags, the default linker script, the output and the sources", () => {
    const manifest = parsed("program /bin/init user/crt0.S user/init.c\n");
    const [program] = manifest.programs;
    if (program === undefined) throw new Error("no program");
    const out = "build/img/program-1.elf";
    expect(programArgv(manifest, program, out)).toEqual([
      ...DEFAULT_USER_CFLAGS,
      "-Wl,-T,user/user.ld",
      ...LINKER_OPTIONS,
      "-o",
      out,
      "user/crt0.S",
      "user/init.c",
    ]);
  });

  it("gives the flags and the linker script of the manifest", () => {
    const manifest = parsed(
      "cflags -m64 -O0\nldscript user/user64.ld\nfile /a b\n",
    );
    const program = { sources: ["a.c", "b.S"] };
    expect(programArgv(manifest, program, "out.elf")).toEqual([
      "-m64",
      "-O0",
      "-Wl,-T,user/user64.ld",
      ...LINKER_OPTIONS,
      "-o",
      "out.elf",
      "a.c",
      "b.S",
    ]);
  });
});
