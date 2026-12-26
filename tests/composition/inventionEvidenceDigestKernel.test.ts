import { describe, expect, it } from "vitest";
import { KERNEL_DIGESTS } from "../../src/domain/invention/inventionEvidenceDigestKernel.js";
import {
  inspectKernelModuleInputSchema,
  kernelModuleSchema,
} from "../../src/domain/native/kernelModule.js";
import {
  compressedKernelModuleContainer,
  kernelModuleFixture,
} from "../../src/native/elf/KernelModule.fixture.js";
import { parseKernelModule } from "../../src/native/elf/KernelModuleParser.js";

const path = "/artifacts/demo.ko";

// The payload REA's parser really makes from module bytes, checked by the result schema.
const inspected = (bytes: Buffer): unknown =>
  kernelModuleSchema.parse(
    parseKernelModule(
      bytes,
      { path, sha256: "ab".repeat(32), bytes: bytes.length },
      inspectKernelModuleInputSchema.parse({ path }),
    ),
  );

describe("KERNEL_DIGESTS.inspect_kernel_module on parsed modules", () => {
  const digest = KERNEL_DIGESTS.inspect_kernel_module;

  it("drafts the facts of a module parsed from ELF bytes", () => {
    expect(digest(inspected(kernelModuleFixture()))).toEqual({
      shape: "Linux kernel module (elf64)",
      does: [
        'modinfo license: "GPL"',
        'modinfo name: "demo"',
        'binds 2 device aliases: "pci:v1", "pci:v2"',
      ],
      works: [
        'modinfo vermagic: "5.15.0 SMP mod_unload"',
        "imports 2 kernel symbols: printk, module_layout",
        "export sections: __ksymtab",
        ".init.text: present (4 bytes)",
        ".exit.text: present (1 byte)",
        "signature trailer: present",
      ],
      gaps: [],
    });
  });

  it("drafts a 32-bit big-endian module the same way", () => {
    const bytes = kernelModuleFixture({ bits: 32, little: false });
    const made = digest(inspected(bytes));
    expect(made?.shape).toBe("Linux kernel module (elf32)");
    expect(made?.works).toContain(
      "imports 2 kernel symbols: printk, module_layout",
    );
  });

  it("states no fact for an executable ELF", () => {
    expect(digest(inspected(kernelModuleFixture({ type: 2 })))).toEqual({
      does: [],
      works: [],
      gaps: [
        "inspect_kernel_module: not a loadable kernel module (ELF type executable)",
      ],
    });
  });

  it("states no fact for a compressed container and quotes the next probe", () => {
    const made = digest(inspected(compressedKernelModuleContainer("gzip")));
    expect(made?.does).toEqual([]);
    expect(made?.works).toEqual([]);
    expect(made?.gaps).toHaveLength(1);
    expect(made?.gaps[0]).toContain(
      'the file is a compressed container (gzip) that was not decoded; next probe external_decompression: "Decompress this gzip container',
    );
  });
});
