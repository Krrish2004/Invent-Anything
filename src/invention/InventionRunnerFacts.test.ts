import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { KERNEL_MARKER } from "../domain/invention/inventionRunnerFiles.js";
import {
  DEVICES_MARKER,
  DRIVERS_MARKER,
  KERNEL64_MARKER,
} from "../domain/invention/inventionRunnerInference.js";
import { readRunnerFacts } from "./InventionRunnerFacts.js";
import { scaffoldInventionRunner } from "./InventionRunnerScaffold.js";

const facts = async (workspace: string) => {
  const result = await readRunnerFacts(workspace, "op");
  if (!result.ok) throw new Error("expected facts");
  return result.value;
};

describe("readRunnerFacts", () => {
  it("returns no files and no package.json for an empty workspace", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    expect(await facts(workspace)).toEqual({ files: [] });
  });

  it("parses package.json and lists the marker files at the root", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await writeFile(
      join(workspace, "package.json"),
      '{"scripts":{"test":"x"}}',
    );
    await writeFile(join(workspace, "go.mod"), "module m\n");
    await writeFile(join(workspace, "pytest.ini"), "");
    await mkdir(join(workspace, "sub"));
    await writeFile(join(workspace, "sub", "Cargo.toml"), "");
    expect(await facts(workspace)).toEqual({
      packageJson: { scripts: { test: "x" } },
      files: ["pytest.ini", "go.mod"],
    });
  });

  it("omits an invalid package.json without failing", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await writeFile(join(workspace, "package.json"), "{nope");
    await writeFile(join(workspace, "Cargo.toml"), "");
    expect(await facts(workspace)).toEqual({ files: ["Cargo.toml"] });
  });

  it("ignores a directory named like a marker file", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(join(workspace, "go.mod"));
    expect(await facts(workspace)).toEqual({ files: [] });
  });
});

describe("readRunnerFacts in a kernel workspace", () => {
  const BOOT_MAKEFILE = "test:\n\t@true\n\nboot:\n\t@true\n";

  const workspaceWith = async (makefile: string, linker: boolean) => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await writeFile(join(workspace, "Makefile"), makefile);
    await mkdir(join(workspace, "arch"));
    if (linker) await writeFile(join(workspace, "arch", "linker.ld"), "");
    return workspace;
  };

  it("lists the kernel marker for a boot target beside arch/linker.ld", async () => {
    const workspace = await workspaceWith(BOOT_MAKEFILE, true);
    expect(await facts(workspace)).toEqual({
      files: ["Makefile", KERNEL_MARKER],
    });
    expect(KERNEL_MARKER).toBe("Makefile:boot");
  });

  it("takes a Makefile with a boot target and no arch/linker.ld as a plain Makefile", async () => {
    const workspace = await workspaceWith(BOOT_MAKEFILE, false);
    expect(await facts(workspace)).toEqual({ files: ["Makefile"] });
  });

  it("ignores a directory named arch/linker.ld", async () => {
    const workspace = await workspaceWith(BOOT_MAKEFILE, false);
    await mkdir(join(workspace, "arch", "linker.ld"));
    expect(await facts(workspace)).toEqual({ files: ["Makefile"] });
  });

  it("does not take the variable line boot:=x or the target boot-all for a boot target", async () => {
    const workspace = await workspaceWith(
      "boot:=x\nboot-all:\n\t@true\nreboot:\n\t@true\n",
      true,
    );
    expect(await facts(workspace)).toEqual({ files: ["Makefile"] });
  });

  it("finds a boot target with prerequisites on any line of the Makefile", async () => {
    const workspace = await workspaceWith(
      "all: boot\n\nboot: kernel.elf\n",
      true,
    );
    expect((await facts(workspace)).files).toContain(KERNEL_MARKER);
  });

  it("lists no kernel marker when arch/linker.ld exists without a Makefile", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    await mkdir(join(workspace, "arch"));
    await writeFile(join(workspace, "arch", "linker.ld"), "");
    expect(await facts(workspace)).toEqual({ files: [] });
  });

  it("lists the devices and 64-bit markers for a Makefile that has both lines", async () => {
    const workspace = await workspaceWith(
      "boot:\n\t@true\nKARCH = x86_64\nREA_BOOT ?=\n",
      true,
    );
    expect((await facts(workspace)).files).toEqual([
      "Makefile",
      KERNEL_MARKER,
      DEVICES_MARKER,
      KERNEL64_MARKER,
    ]);
  });

  it("takes no marker from a REA_BOOT?=x line or a KARCH line with a trailing space", async () => {
    const workspace = await workspaceWith(
      "boot:\n\t@true\nREA_BOOT?=x\nKARCH = x86_64 \n",
      true,
    );
    expect((await facts(workspace)).files).toEqual(["Makefile", KERNEL_MARKER]);
  });

  it("lists no marker for a Makefile with the REA_BOOT line and no arch/linker.ld", async () => {
    const workspace = await workspaceWith(
      `${BOOT_MAKEFILE}REA_BOOT ?=\n`,
      false,
    );
    expect(await facts(workspace)).toEqual({ files: ["Makefile"] });
  });
});

describe("readRunnerFacts of a scaffolded workspace", () => {
  it("lists the kernel's device build support and helper files", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const written = await scaffoldInventionRunner(workspace, "kernel", "op");
    expect(written.ok).toBe(true);
    expect((await facts(workspace)).files).toEqual([
      "Makefile",
      KERNEL_MARKER,
      DEVICES_MARKER,
      DRIVERS_MARKER,
      "arch/frame.h",
      "arch/mmio.h",
    ]);
  });

  it("adds the 64-bit marker to a kernel64 workspace", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const written = await scaffoldInventionRunner(workspace, "kernel64", "op");
    expect(written.ok).toBe(true);
    expect((await facts(workspace)).files).toEqual([
      "Makefile",
      KERNEL_MARKER,
      DEVICES_MARKER,
      KERNEL64_MARKER,
      DRIVERS_MARKER,
      "arch/frame.h",
      "arch/mmio.h",
    ]);
  });

  it("lists none of the three markers for a C workspace", async () => {
    const workspace = await createTestTempDirectory("rea-invention-");
    const written = await scaffoldInventionRunner(workspace, "c", "op");
    expect(written.ok).toBe(true);
    expect(await facts(workspace)).toEqual({ files: ["Makefile"] });
  });
});
