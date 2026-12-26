/** What differs between the two kernel workspaces; the rest of the Makefile is one shared text. */
export interface KernelVariant {
  /** The --runner value that writes this workspace. */
  readonly runner: "kernel" | "kernel64";
  /** KARCH: the suffix of the QEMU program (qemu-system-<arch>). */
  readonly arch: "i386" | "x86_64";
  /** KARCH_BITS: the word in the kcheck failure line. */
  readonly bits: "32-bit" | "64-bit";
  /** The words in the first header line, such as `freestanding i386, multiboot v1`. */
  readonly summary: string;
  /** KARCH_CFLAGS: the compiler flags that select the target. */
  readonly cflags: string;
  /** KARCH_LDFLAGS: the linker flags that select the output. */
  readonly ldflags: string;
  /** KOBJCOPY: the command that turns the linked kernel into the image QEMU loads, or "". */
  readonly objcopy: string;
  /** Header comment lines of this target, without the leading `# `: the entry code and the C rules. */
  readonly notes: readonly string[];
}

/** The 32-bit workspace of `ia invent --runner kernel`: i386, loaded by multiboot v1, booted as linked. */
export const KERNEL_VARIANT: KernelVariant = {
  runner: "kernel",
  arch: "i386",
  bits: "32-bit",
  summary: "freestanding i386, multiboot v1",
  cflags: "-m32",
  ldflags: "-m elf_i386",
  objcopy: "",
  notes: [
    "arch/boot.S calls kmain(unsigned int magic, unsigned int info) with the multiboot magic (0x2BADB002)",
    "and the address of the multiboot information; void kmain(void) also works.",
    "Do not divide 64-bit values: there is no libgcc.",
  ],
};

/** One make assignment. make keeps the spaces after a value, so the value is trimmed and an empty one leaves nothing after the sign. */
const assign = (name: string, value: string): string => {
  const text = value.trim();
  return text === "" ? `${name} =` : `${name} = ${text}`;
};

/**
 * The block of five make variables in which the kernel workspaces differ, under a comment line that
 * names the runner. It starts with one empty line and ends with a newline, as every rule part of the
 * kernel Makefile does. The build and boot rules read the variables; the runner facts read the KARCH
 * line. A value must hold no `#` (make would cut it there) and no line break.
 */
export const kernelVariantBlock = (variant: KernelVariant): string =>
  [
    "",
    `# The target of this kernel workspace, set by ia invent --runner ${variant.runner}.`,
    assign("KARCH", variant.arch),
    assign("KARCH_BITS", variant.bits),
    assign("KARCH_CFLAGS", variant.cflags),
    assign("KARCH_LDFLAGS", variant.ldflags),
    assign("KOBJCOPY", variant.objcopy),
    "",
  ].join("\n");
