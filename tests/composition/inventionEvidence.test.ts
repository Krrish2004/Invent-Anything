import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  analyzeInventionTarget,
  writeInventionEvidenceBundle,
} from "../../src/composition/inventionEvidence.js";
import { AnalysisInputError } from "../../src/domain/analysisErrorCore.js";
import { draftKnowledgeFromEvidence } from "../../src/domain/invention/inventionEvidenceDraft.js";
import { devicetreeFixture } from "../../src/firmware/devicetree/Devicetree.fixture.js";
import { kernelModuleFixture } from "../../src/native/elf/KernelModule.fixture.js";
import { createTestTempDirectory } from "../fixtures/temporaryDirectory.js";

const dirs: string[] = [];
const scratch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), "ia-evidence-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const message = (error: unknown): string =>
  error instanceof AnalysisInputError ? (error.userMessage ?? "") : "";

describe("analyzeInventionTarget", () => {
  it("inspects a file, keeps failed probes as failures and seals a bundle", async () => {
    const dir = await scratch();
    const target = join(dir, "sample.zip");
    const writer = new ZipWriter(new Uint8ArrayWriter());
    await writer.add("readme.txt", new TextReader("hello from a zip\n"));
    await writeFile(target, await writer.close());
    const analyzed = await analyzeInventionTarget(
      { ...process.env },
      target,
      undefined,
      ["no_such_operation"],
    );
    if (!analyzed.ok) throw new Error(message(analyzed.error));
    expect(analyzed.value.records).toHaveLength(1);
    expect(analyzed.value.records[0]?.operation).toBe("inspect_artifact");
    expect(analyzed.value.failures).toEqual([
      { operation: "no_such_operation", reason: expect.any(String) },
    ]);
    const path = join(dir, "nested", "bundle.json");
    const written = await writeInventionEvidenceBundle(
      path,
      analyzed.value.records,
      "gather_invention_knowledge",
    );
    expect(written).toEqual({ ok: true, value: null });
    const bundle = JSON.parse(await readFile(path, "utf8")) as unknown;
    expect(JSON.stringify(bundle)).toContain(
      analyzed.value.records[0]?.evidence_id,
    );
  });

  it("refuses a target REA cannot inspect, naming it", async () => {
    const dir = await scratch();
    const missing = join(dir, "missing.bin");
    const analyzed = await analyzeInventionTarget({ ...process.env }, missing);
    expect(analyzed.ok).toBe(false);
    if (analyzed.ok) return;
    expect(message(analyzed.error)).toContain(
      `REA could not inspect ${missing}`,
    );
    expect(message(analyzed.error)).toMatch(/\(target_unavailable\)$/u);
  });
});

describe("analyzeInventionTarget with file inspectors", () => {
  const prefix = "rea-ia-evidence-inspectors-";

  it("runs a named file inspector after the artifact inspection and drafts the module's facts", async () => {
    const dir = await createTestTempDirectory(prefix);
    const target = join(dir, "m.ko");
    await writeFile(target, kernelModuleFixture());
    const analyzed = await analyzeInventionTarget(
      { ...process.env },
      target,
      undefined,
      ["inspect_kernel_module", "inspect_devicetree", "no_such_operation"],
    );
    if (!analyzed.ok) throw new Error(message(analyzed.error));
    const { records, failures } = analyzed.value;
    expect(records.map((record) => record.operation)).toEqual([
      "inspect_artifact",
      "inspect_kernel_module",
    ]);
    expect(records[1]).toMatchObject({
      confidence: "observed",
      normalized_result: { applicability: "applicable" },
    });
    // An inspector that refuses the file says why; a name REA does not know fails as before.
    expect(failures).toEqual([
      {
        operation: "inspect_devicetree",
        reason: expect.stringContaining("Not a flattened devicetree blob"),
      },
      { operation: "no_such_operation", reason: expect.any(String) },
    ]);
    const written = await writeInventionEvidenceBundle(
      join(dir, "bundle.json"),
      records,
      "gather_invention_knowledge",
    );
    expect(written).toEqual({ ok: true, value: null });
    // The fixture's .modinfo holds license=GPL and the aliases pci:v1 and pci:v2.
    const draft = draftKnowledgeFromEvidence(records, "demo driver");
    expect(draft.what_it_does).toContain('modinfo license: "GPL"');
    expect(draft.what_it_does).toContain(
      'binds 2 device aliases: "pci:v1", "pci:v2"',
    );
    expect(draft.sources.map((source) => source.evidence_id)).toEqual(
      records.map((record) => record.evidence_id),
    );
    expect(draft.sources).toHaveLength(2);
  }, 60_000);

  it("gathers a file the artifact inspection cannot open when a named inspector reads it", async () => {
    const dir = await createTestTempDirectory(prefix);
    const target = join(dir, "board.dtb");
    await writeFile(target, devicetreeFixture());
    const analyzed = await analyzeInventionTarget(
      { ...process.env },
      target,
      undefined,
      ["inspect_devicetree", "inspect_kernel_module"],
    );
    if (!analyzed.ok) throw new Error(message(analyzed.error));
    const { records, failures } = analyzed.value;
    expect(records.map((record) => record.operation)).toEqual([
      "inspect_devicetree",
    ]);
    expect(records[0]?.normalized_result).toMatchObject({
      summary: { compatible: ["test,board"] },
    });
    // The refused inspection is one more failure, and an input refusal names what was wrong with the file.
    expect(failures).toEqual([
      { operation: "inspect_artifact", reason: expect.any(String) },
      {
        operation: "inspect_kernel_module",
        reason: expect.stringMatching(
          /^Invalid analysis input for inspect_kernel_module: \S/u,
        ),
      },
    ]);
    const unread = await analyzeInventionTarget(
      { ...process.env },
      target,
      undefined,
      ["inspect_kernel_module"],
    );
    expect(unread.ok).toBe(false);
    if (unread.ok) return;
    expect(message(unread.error)).toContain(`REA could not inspect ${target}`);
    // Nothing read the file, so the error also carries the reason of the named inspector.
    expect(message(unread.error)).toContain(
      "; inspect_kernel_module: Invalid analysis input for inspect_kernel_module: ",
    );
  }, 60_000);
});

describe("analyzeInventionTarget when a file inspector refuses", () => {
  const prefix = "rea-ia-evidence-refusals-";

  it("names the resolved path when a named inspector refuses a symlinked target", async () => {
    const dir = await createTestTempDirectory(prefix);
    const real = join(dir, "board.dtb");
    const link = join(dir, "current.dtb");
    await writeFile(real, devicetreeFixture());
    await symlink(real, link);
    const unread = await analyzeInventionTarget(
      { ...process.env },
      link,
      undefined,
      ["inspect_devicetree"],
    );
    expect(unread.ok).toBe(false);
    if (unread.ok) return;
    // The inspector does not follow a symlink; its refusal names the path to gather from instead.
    const reason = message(unread.error);
    expect(reason).toContain(
      `; inspect_devicetree: Invalid analysis input for inspect_devicetree: Expected a regular file without a symlink: ${link}`,
    );
    expect(reason).toContain(
      `Retry with the resolved regular file path ${real}.`,
    );
  }, 60_000);

  it("hands the caller's signal to a named file inspector", async () => {
    const dir = await createTestTempDirectory(prefix);
    const target = join(dir, "m.ko");
    await writeFile(target, kernelModuleFixture());
    const stopped = await analyzeInventionTarget(
      { ...process.env },
      target,
      AbortSignal.abort(),
      ["inspect_kernel_module"],
    );
    // An inspector that did not get the signal would read the module, and the result would be ok.
    expect(stopped.ok).toBe(false);
    if (stopped.ok) return;
    expect(message(stopped.error)).toContain(
      "; inspect_kernel_module: Analysis operation was cancelled: inspect_kernel_module",
    );
  }, 60_000);
});

describe("writeInventionEvidenceBundle", () => {
  it("replaces an earlier bundle at the same path", async () => {
    const dir = await scratch();
    const path = join(dir, "bundle.json");
    const target = join(dir, "sample.zip");
    const writer = new ZipWriter(new Uint8ArrayWriter());
    await writer.add("readme.txt", new TextReader("hi\n"));
    await writeFile(target, await writer.close());
    const inspected = await analyzeInventionTarget({ ...process.env }, target);
    if (!inspected.ok) throw new Error(message(inspected.error));
    const { records } = inspected.value;
    const first = await writeInventionEvidenceBundle(path, records, "op");
    await writeFile(path, "stale");
    const second = await writeInventionEvidenceBundle(path, records, "op");
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(await readFile(path, "utf8")).not.toBe("stale");
  });

  it("refuses records that cannot be sealed", async () => {
    const dir = await scratch();
    const written = await writeInventionEvidenceBundle(
      join(dir, "bundle.json"),
      [{ evidence_id: "not-an-id" } as never],
      "gather_invention_knowledge",
    );
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(message(written.error)).toContain("cannot be sealed into a bundle");
  });
});
