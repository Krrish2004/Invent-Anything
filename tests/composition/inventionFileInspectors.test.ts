import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FIT_EMBEDDED } from "../../src/artifacts/fit/FitImage.fixture.js";
import {
  fileInspectorOf,
  oneShot,
} from "../../src/composition/inventionFileInspectors.js";
import { AnalysisInputError } from "../../src/domain/analysisErrorCore.js";
import type { Evidence } from "../../src/domain/evidence.js";
import {
  GATHER_FILE_INSPECTORS,
  type GatherFileInspector,
} from "../../src/domain/invention/inventionGatherFields.js";
import { MAX_INSPECT_ELF_NOTE_ENTRIES } from "../../src/domain/native/elfNotes.js";
import { err } from "../../src/domain/result.js";
import { devicetreeFixture } from "../../src/firmware/devicetree/Devicetree.fixture.js";
import {
  elfNoteFixture,
  gnuAbiTagNote,
} from "../../src/native/elf/ElfNotes.fixture.js";
import { kernelBuildConfigFixture } from "../../src/native/elf/KernelBuildConfig.fixture.js";
import { kernelModuleFixture } from "../../src/native/elf/KernelModule.fixture.js";
import { createTestTempDirectory } from "../fixtures/temporaryDirectory.js";

const PREFIX = "rea-ia-file-inspectors-";
// The descriptor of the build id note that elfNoteFixture writes by default.
const BUILD_ID = "0123456789abcdef0123456789abcdef01234567";

/** Write the bytes to a file in a fresh folder, run the named inspector on it for real, and check whose Evidence came back. */
const inspected = async (
  operation: GatherFileInspector,
  name: string,
  bytes: Buffer,
): Promise<Evidence> => {
  const path = join(await createTestTempDirectory(PREFIX), name);
  await writeFile(path, bytes);
  const inspect = fileInspectorOf(operation);
  if (inspect === undefined) throw new Error(`no inspector for ${operation}`);
  const result = await inspect(path);
  if (!result.ok) throw result.error;
  const evidence = result.value;
  expect(evidence.operation).toBe(operation);
  expect(evidence.confidence).toBe("observed");
  expect(evidence.parameters).toMatchObject({ path });
  expect(evidence.subject?.digest.sha256).toBe(
    createHash("sha256").update(bytes).digest("hex"),
  );
  return evidence;
};

describe("fileInspectorOf on real files", () => {
  it("inspects a kernel module", async () => {
    const evidence = await inspected(
      "inspect_kernel_module",
      "m.ko",
      kernelModuleFixture(),
    );
    expect(evidence.subject?.format).toBe("elf");
    expect(evidence.normalized_result).toMatchObject({
      applicability: "applicable",
      type_name: "relocatable",
      modinfo: {
        entries: expect.arrayContaining([
          expect.objectContaining({ key: "license", value: "GPL" }),
          expect.objectContaining({ key: "alias", value: "pci:v1" }),
          expect.objectContaining({ key: "alias", value: "pci:v2" }),
        ]),
      },
    });
  });

  it("inspects a kernel image with an embedded build config", async () => {
    const evidence = await inspected(
      "inspect_kernel_build_config",
      "vmlinux",
      kernelBuildConfigFixture(),
    );
    expect(evidence.normalized_result).toMatchObject({
      banner: { status: "present", version: "6.6.0" },
      config: { status: "present", option_count: 9 },
    });
  });

  it("inspects a devicetree blob", async () => {
    const evidence = await inspected(
      "inspect_devicetree",
      "board.dtb",
      devicetreeFixture(),
    );
    expect(evidence.normalized_result).toMatchObject({
      summary: { compatible: ["test,board"], model: "Test board" },
    });
  });

  it("reads the tree of a FIT image itself, not the board devicetree inside it", async () => {
    const evidence = await inspected(
      "inspect_devicetree",
      "boot.itb",
      FIT_EMBEDDED,
    );
    // The flat_dt image stays the bytes of a data property: extract it and gather it as its own target.
    expect(evidence.normalized_result).toMatchObject({
      summary: { compatible: null, model: null },
      nodes: expect.arrayContaining([
        expect.objectContaining({ path: "/images/fdt-1" }),
      ]),
    });
  });

  it("inspects the notes of an ELF file", async () => {
    const evidence = await inspected(
      "inspect_elf_notes",
      "program",
      elfNoteFixture(),
    );
    expect(evidence.normalized_result).toMatchObject({
      entries: expect.arrayContaining([
        expect.objectContaining({
          type_name: "gnu_build_id",
          gnu: expect.objectContaining({ build_id_hex: BUILD_ID }),
        }),
      ]),
    });
  });

  it("reads more ELF notes than the inspector's default budget of 32", async () => {
    // Twenty notes that PT_NOTE and SHT_NOTE both list count as forty.
    const notes = Buffer.concat(
      Array.from({ length: 20 }, () => gnuAbiTagNote()),
    );
    const evidence = await inspected(
      "inspect_elf_notes",
      "vmlinux",
      elfNoteFixture({ notes }),
    );
    expect(evidence.parameters).toMatchObject({
      max_entries: MAX_INSPECT_ELF_NOTE_ENTRIES,
    });
    expect(evidence.normalized_result).toMatchObject({
      coverage: { status: "complete", examined_entries: 40 },
    });
  });
});

describe("fileInspectorOf", () => {
  it("has an inspector for every name a gather request may give", () => {
    for (const name of GATHER_FILE_INSPECTORS)
      expect(fileInspectorOf(name), name).toBeTypeOf("function");
  });

  it("has no inspector for another operation or for an inherited name", () => {
    for (const name of [
      "inspect_artifact",
      "no_such_operation",
      "INSPECT_KERNEL_MODULE",
      "constructor",
      "toString",
      "hasOwnProperty",
      "__proto__",
      "",
    ])
      expect(fileInspectorOf(name), name).toBeUndefined();
  });

  it("returns a refusal for a missing file instead of throwing", async () => {
    const missing = join(await createTestTempDirectory(PREFIX), "missing");
    for (const name of GATHER_FILE_INSPECTORS) {
      const result = await fileInspectorOf(name)?.(missing);
      expect(result, name).toMatchObject({
        ok: false,
        error: { _tag: "AnalysisInputError", operation: name },
      });
    }
  });

  it("hands the caller's signal to the inspection", async () => {
    const path = join(await createTestTempDirectory(PREFIX), "m.ko");
    await writeFile(path, kernelModuleFixture());
    const inspect = fileInspectorOf("inspect_kernel_module");
    const stopped = await inspect?.(path, AbortSignal.abort());
    expect(stopped).toMatchObject({
      ok: false,
      error: { _tag: "AnalysisCancelledError" },
    });
    // The same inspector answers again afterwards: each call has its own service.
    expect(await inspect?.(path)).toMatchObject({ ok: true });
  });
});

describe("oneShot", () => {
  it("passes the limits and the signal, and closes the service when the inspection throws", async () => {
    const seen: unknown[] = [];
    const failing = oneShot(
      () => ({
        inspect: (input, options) => {
          seen.push(input, options);
          return Promise.reject(new Error("boom"));
        },
        close: () => {
          seen.push("closed");
          return Promise.resolve();
        },
      }),
      { max_entries: 7 },
    );
    await expect(failing("/x")).rejects.toThrow("boom");
    const signal = AbortSignal.abort();
    await expect(failing("/y", signal)).rejects.toThrow("boom");
    // Without a signal the options hold no signal key at all.
    expect(seen).toStrictEqual([
      { path: "/x", max_entries: 7 },
      {},
      "closed",
      { path: "/y", max_entries: 7 },
      { signal },
      "closed",
    ]);
  });

  it("gives the inspection's answer after closing the service", async () => {
    const seen: string[] = [];
    const refused = err(new AnalysisInputError("inspect_elf_notes"));
    const refusing = oneShot(() => ({
      inspect: () => {
        seen.push("inspected");
        return Promise.resolve(refused);
      },
      close: () => {
        seen.push("closed");
        return Promise.resolve();
      },
    }));
    expect(await refusing("/x")).toBe(refused);
    expect(seen).toEqual(["inspected", "closed"]);
  });
});
