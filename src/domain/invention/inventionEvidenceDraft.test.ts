import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artifactInspectionResultSchema } from "../artifactInspection.js";

import { inventionKnowledgeSchema } from "./inventionLedger.js";
import {
  draftKnowledgeFromEvidence,
  evidenceDraftStatesNothing,
  type DraftRecord,
} from "./inventionEvidenceDraft.js";

const id = (c: string) => `ev_${c.repeat(64)}`;
const record = (over: Partial<DraftRecord> = {}): DraftRecord => ({
  evidence_id: id("a"),
  operation: "list_strings",
  predicate_type: "strings-listed",
  confidence: "observed",
  limitations: [],
  subject: { format: "elf" },
  normalized_result: {},
  ...over,
});
const inspection = (over: Record<string, unknown> = {}) =>
  record({
    evidence_id: id("b"),
    operation: "inspect_artifact",
    predicate_type: "artifact-inspected",
    confidence: "derived",
    normalized_result: {
      __inspection_fixture: true,
      subject: {
        root_format: "zip",
        root_sha256: "0123456789abcdef".repeat(4),
      },
      observations: [
        { kind: "root-manifest", subject: "manifest.json" },
        { kind: "integrity", subject: "sha256 matches" },
        { kind: "root-manifest", subject: "app.json" },
      ],
      hypotheses: [{ statement: "Is an app bundle", confidence: "medium" }],
      contradictions: [{ statement: "md5 differs" }],
      unexplored_branches: [
        {
          detail: "inner dex",
          next_probe: {
            operation: "inspect_android_package",
            rationale: "decode",
          },
        },
        { detail: "blob", next_probe: null },
      ],
      ...over,
    },
  });
const SILENT =
  "list_strings (strings-listed): no facts drafted from this record";

// Only the marked inspection fixtures use a stub in place of inventory substeps.
const mockInspectionFixtures = () => {
  beforeEach(() => {
    const actual = artifactInspectionResultSchema.safeParse.bind(
      artifactInspectionResultSchema,
    );
    vi.spyOn(artifactInspectionResultSchema, "safeParse").mockImplementation(((
      value: unknown,
    ) =>
      typeof value === "object" &&
      value !== null &&
      "__inspection_fixture" in value &&
      "subject" in value &&
      (value as { subject?: unknown }).subject !== undefined
        ? { success: true, data: value }
        : actual(value)) as never);
  });
  afterEach(() => vi.restoreAllMocks());
};

describe("draftKnowledgeFromEvidence", () => {
  mockInspectionFixtures();

  it("drafts from an inspect_artifact record", () => {
    const d = draftKnowledgeFromEvidence([inspection()], "Widget");
    expect(d.what_it_is).toBe("Widget: a zip artifact (sha256 0123456789ab)");
    expect(d.what_it_does).toContain("Is an app bundle (medium)");
    expect(d.how_it_works).toContain("root-manifest: manifest.json; app.json");
    expect(d.how_it_works).toContain("integrity: sha256 matches");
    expect(d.gaps).toEqual([
      "inner dex (next probe: inspect_android_package — decode)",
      "blob",
      "md5 differs",
    ]);
    expect(d.sources).toEqual([
      {
        basis: "derived",
        reference: "inspect_artifact: artifact-inspected",
        evidence_id: id("b"),
      },
    ]);
  });

  it("adds a gap and no text line for a record that states no fact", () => {
    const d = draftKnowledgeFromEvidence(
      [
        record({ limitations: ["partial"] }),
        record({ evidence_id: id("c"), subject: null }),
      ],
      "Thing",
    );
    expect(d.what_it_is).toBe("Thing: a elf artifact");
    expect(d.what_it_does).toBe("No evidence describes what it does yet.");
    expect(d.how_it_works).toBe("No evidence describes how it works yet.");
    expect(d.gaps).toEqual([
      "partial",
      SILENT,
      SILENT,
      "what it does",
      "how it works",
    ]);
    expect(d.sources).toHaveLength(2);
  });

  it("drafts the top-level fields of a record no table digests", () => {
    const d = draftKnowledgeFromEvidence(
      [record({ normalized_result: { count: 3, name: "x" } })],
      "T",
    );
    expect(d.what_it_does).toBe("No evidence describes what it does yet.");
    expect(d.how_it_works).toBe(
      'list_strings count: 3\nlist_strings name: "x"',
    );
    expect(d.gaps).toEqual(["what it does"]);
  });

  it("drafts an unparsable inspect_artifact result like any other record", () => {
    const d = draftKnowledgeFromEvidence(
      [
        inspection({ subject: undefined }),
        record({ operation: "inspect_artifact", normalized_result: 3 }),
      ],
      "T",
    );
    expect(d.what_it_is).toBe("T: a elf artifact");
    expect(d.what_it_does).toBe("No evidence describes what it does yet.");
    expect(d.how_it_works).toContain("inspect_artifact hypotheses: 1 item");
    expect(d.gaps).toContain(
      "inspect_artifact (strings-listed): no facts drafted from this record",
    );
  });

  it("names the subject by an inspection before any subject format", () => {
    const d = draftKnowledgeFromEvidence([record(), inspection()], "Widget");
    expect(d.what_it_is).toBe("Widget: a zip artifact (sha256 0123456789ab)");
    expect(d.gaps).toContain(SILENT);
  });

  it("deduplicates sources by evidence id in record order", () => {
    const d = draftKnowledgeFromEvidence(
      [record(), record(), record({ evidence_id: id("d") })],
      "T",
    );
    expect(d.sources.map((s) => s.evidence_id)).toEqual([id("a"), id("d")]);
  });

  it("says plainly when there is no content and lists the gaps", () => {
    const d = draftKnowledgeFromEvidence([], "Empty");
    expect(d.what_it_is).toBe("Empty: no evidence names its format.");
    expect(d.what_it_does).toBe("No evidence describes what it does yet.");
    expect(d.how_it_works).toBe("No evidence describes how it works yet.");
    expect(d.gaps).toEqual(["what it is", "what it does", "how it works"]);
    expect(d.sources).toEqual([]);
  });

  it("lists how it works as a gap when an inspection has no observations", () => {
    const d = draftKnowledgeFromEvidence(
      [inspection({ observations: [] })],
      "T",
    );
    expect(d.how_it_works).toBe("No evidence describes how it works yet.");
    expect(d.gaps).toContain("how it works");
  });

  it("caps texts and yields knowledge the ledger schema accepts", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      record({
        evidence_id: `ev_${i.toString(16).padStart(64, "0")}`,
        operation: "x".repeat(300),
        normalized_result: { note: "y".repeat(300) },
      }),
    );
    const d = draftKnowledgeFromEvidence(many, "Big");
    expect(d.what_it_does.length).toBeLessThanOrEqual(4000);
    expect(d.how_it_works).toHaveLength(4000);
    expect(d.sources).toHaveLength(32);
    expect(d.gaps).toContain(
      "Draft cites 32 of 40 Evidence records. Use evidence_ids to select records from the bundle.",
    );
    const { gaps: _gaps, ...knowledge } = d;
    expect(inventionKnowledgeSchema.safeParse(knowledge).success).toBe(true);
  });
});

describe("draftKnowledgeFromEvidence with a kernel module record", () => {
  mockInspectionFixtures();
  const sha = "c".repeat(64);
  const span = { offset: 64, bytes: 8 };
  const entry = (index: number, key: string, value: string) => ({
    index,
    location: span,
    key,
    value,
    raw_sha256: sha,
    raw_hex: null,
    status: "observed",
    reason: null,
    omitted_fields: [],
  });
  const moduleRecord = (c: string, entries: ReturnType<typeof entry>[]) =>
    record({
      evidence_id: id(c),
      operation: "inspect_kernel_module",
      predicate_type: "kernel-module-inspected",
      limitations: ["The module was not executed."],
      normalized_result: {
        artifact: { path: "/modules/demo.ko", sha256: sha, bytes: 4096 },
        format: "elf64",
        byte_order: "little",
        machine: 62,
        type: 1,
        type_name: "relocatable",
        applicability: "applicable",
        compression: null,
        next_probe: null,
        modinfo: {
          status: "present",
          location: span,
          sha256: sha,
          entries,
          reason: null,
        },
        versions: null,
        this_module: null,
        ksymtab: null,
        init_text: null,
        exit_text: null,
        signature: null,
        coverage: { status: "complete", examined_entries: entries.length },
        limitations: ["The module was not executed."],
      },
    });
  const demo = moduleRecord("e", [
    entry(0, "license", "GPL"),
    entry(1, "alias", "pci:v00001AF4d00001050sv*sd*bc*sc*i*"),
    entry(2, "vermagic", "6.8.0 SMP mod_unload"),
  ]);

  it("drafts the facts of the module and cites the record once", () => {
    const d = draftKnowledgeFromEvidence([demo], "Demo");
    expect(d.what_it_is).toBe("Demo: a Linux kernel module (elf64)");
    expect(d.what_it_does).toBe(
      'modinfo license: "GPL"\nbinds 1 device alias: "pci:v00001AF4d00001050sv*sd*bc*sc*i*"',
    );
    expect(d.how_it_works).toBe('modinfo vermagic: "6.8.0 SMP mod_unload"');
    expect(d.gaps).toEqual(["The module was not executed."]);
    expect(d.sources).toEqual([
      {
        basis: "observed",
        reference: "inspect_kernel_module: kernel-module-inspected",
        evidence_id: id("e"),
      },
    ]);
  });

  it("names the subject by a digested shape before any subject format", () => {
    const d = draftKnowledgeFromEvidence([record(), demo], "Demo");
    expect(d.what_it_is).toBe("Demo: a Linux kernel module (elf64)");
    expect(d.gaps).toEqual([SILENT, "The module was not executed."]);
  });

  it("prefers the module shape over the artifact format in either record order", () => {
    const artifact = inspection({
      subject: { root_format: "elf", root_sha256: sha },
    });
    for (const records of [
      [artifact, demo],
      [demo, artifact],
    ]) {
      const draft = draftKnowledgeFromEvidence(records, "Demo");
      expect(draft.what_it_is).toBe("Demo: a Linux kernel module (elf64)");
      expect(draft.sources.map(({ evidence_id }) => evidence_id)).toEqual(
        records.map(({ evidence_id }) => evidence_id),
      );
    }
  });

  it("knows a draft that states nothing", () => {
    const draft = (...records: DraftRecord[]) =>
      draftKnowledgeFromEvidence(records, "T");
    const half = record({
      evidence_id: id("c"),
      normalized_result: { count: 3 },
    });
    expect(evidenceDraftStatesNothing(draft())).toBe(true);
    expect(evidenceDraftStatesNothing(draft(record(), record()))).toBe(true);
    expect(evidenceDraftStatesNothing(draft(record(), half))).toBe(false);
    expect(draft(record(), half, half).how_it_works).toBe(
      "list_strings count: 3",
    );
    expect(evidenceDraftStatesNothing(draft(demo))).toBe(false);
    const does = { ...draft(), what_it_does: "It draws to the screen." };
    expect(evidenceDraftStatesNothing(does)).toBe(false);
  });

  it("keeps digested texts inside the limits of the ledger schema", () => {
    const aliases = Array.from({ length: 16 }, (_, index) =>
      entry(index, "alias", `pci:${String(index).repeat(300)}`),
    );
    const records = ["1", "2", "3"].map((c) => moduleRecord(c, aliases));
    const d = draftKnowledgeFromEvidence(records, "Big");
    expect(d.what_it_does).toHaveLength(4000);
    expect(d.what_it_does).toMatch(/^binds 16 device aliases: "pci:0000/u);
    expect(d.sources).toHaveLength(3);
    const { gaps: _gaps, ...knowledge } = d;
    expect(inventionKnowledgeSchema.safeParse(knowledge).success).toBe(true);
  });
});

describe("draftKnowledgeFromEvidence with a devicetree record", () => {
  const sha = "d".repeat(64);
  const limitation = "Phandle references cover only single-cell properties.";
  const strings = (name: string, value: string) => ({
    name,
    offset: 96,
    bytes: 8,
    hex: "",
    truncated: false,
    derived: {
      confidence: "derived",
      strings: [value],
      cells: null,
      reg: null,
    },
  });
  const reg = {
    name: "reg",
    offset: 128,
    bytes: 8,
    hex: "0000100000000100",
    truncated: false,
    derived: {
      confidence: "derived",
      strings: null,
      cells: null,
      reg: [{ address: "0x1000", size: "0x100" }],
    },
  };
  const board = record({
    evidence_id: id("f"),
    operation: "inspect_devicetree",
    predicate_type: "devicetree-inspected",
    limitations: [limitation],
    subject: { format: "file" },
    normalized_result: {
      artifact: { path: "/boards/demo.dtb", sha256: sha, bytes: 4096 },
      header: {
        magic: 0xd00dfeed,
        totalsize: 4096,
        off_dt_struct: 72,
        off_dt_strings: 2048,
        off_mem_rsvmap: 40,
        version: 17,
        last_comp_version: 16,
        boot_cpuid_phys: 0,
        size_dt_strings: 128,
        size_dt_struct: 1024,
      },
      reservations: [],
      nodes: [
        {
          path: "/",
          parent: null,
          offset: 72,
          properties: [strings("compatible", "acme,board")],
        },
        {
          path: "/serial@1000",
          parent: "/",
          offset: 160,
          properties: [strings("compatible", "ns16550a"), reg],
        },
      ],
      references: [],
      summary: {
        confidence: "derived",
        compatible: ["acme,board"],
        model: null,
        bootargs: null,
        stdout_path: null,
        aliases: [],
      },
      coverage: {
        status: "complete",
        examined_nodes: 2,
        examined_properties: 3,
      },
      limitations: [limitation],
    },
  });

  it("drafts the compatible lines of a devicetree and cites the record", () => {
    const d = draftKnowledgeFromEvidence([board], "Board");
    expect(d.what_it_is).toBe("Board: a flattened devicetree");
    expect(d.what_it_does).toBe('board compatible: "acme,board"');
    expect(d.how_it_works).toBe(
      '/serial@1000: compatible "ns16550a"; reg 0x1000 +0x100\ndevicetree nodes: 2',
    );
    expect(d.gaps).toEqual([limitation]);
    expect(d.sources).toEqual([
      {
        basis: "observed",
        reference: "inspect_devicetree: devicetree-inspected",
        evidence_id: id("f"),
      },
    ]);
  });

  it("drafts a devicetree record of another shape by its top-level fields", () => {
    const other = record({
      operation: "inspect_devicetree",
      predicate_type: "devicetree-inspected",
      normalized_result: { nodes: 2 },
    });
    const d = draftKnowledgeFromEvidence([other], "Board");
    expect(d.what_it_is).toBe("Board: a elf artifact");
    expect(d.how_it_works).toBe("inspect_devicetree nodes: 2");
    expect(d.gaps).toEqual([
      "inspect_devicetree: the payload is not what this operation's schema describes; only its top-level fields are drafted",
      "what it does",
    ]);
  });
});

describe("draftKnowledgeFromEvidence with a GPU code objects record", () => {
  it("states no fact and warns that it is not driver knowledge", () => {
    const empty = record({
      operation: "inspect_gpu_code_objects",
      predicate_type: "gpu-code-objects-inspected",
      subject: { format: "file" },
      normalized_result: {
        artifact: {
          path: "/apps/renderer",
          file_size: 8192,
          sha256: "e".repeat(64),
          bytes_read: 8192,
        },
        format: "elf",
        analysis: "inventory",
        objects: [],
        kernels: [],
        ptx_artifacts: [],
        coverage: {
          discovery_scope: "supported-section-names-and-standalone-formats",
          discovery: "complete",
          payloads: "not-requested",
          examined_sections: 12,
          unknown_section_names: 0,
        },
        limitations: [],
      },
    });
    const d = draftKnowledgeFromEvidence([empty], "Renderer");
    expect(d.what_it_is).toBe("Renderer: a file artifact");
    expect(evidenceDraftStatesNothing(d)).toBe(true);
    expect(d.gaps).toEqual([
      "inspect_gpu_code_objects: no GPU code object was found (discovery complete)",
      "This evidence describes GPU compute code that an application carries (CUDA, HIP); it says nothing about a graphics driver or its registers.",
      "inspect_gpu_code_objects (gpu-code-objects-inspected): no facts drafted from this record",
      "what it does",
      "how it works",
    ]);
  });
});

describe("draftKnowledgeFromEvidence with a firmware regions record", () => {
  it("drafts the regions of a firmware image and says the sizes are unvalidated", () => {
    const scan = record({
      evidence_id: id("9"),
      operation: "inspect_firmware_regions",
      predicate_type: "firmware-regions-inspected",
      subject: { format: "file" },
      normalized_result: {
        engine: {
          name: "binwalk",
          version: "3.1.0",
          executable_path: "/usr/bin/binwalk",
          executable_sha256: "a".repeat(64),
          source_revision: null,
          worker_count: 1,
        },
        input_size: 4096,
        regions: [
          {
            provider_id: "r0",
            offset: 64,
            reported_size: 1024,
            signature: "squashfs",
            description: "SquashFS file system",
            reported_confidence: 250,
            size_basis: "provider_reported_validation_unknown",
          },
        ],
        coverage: "signature_scan",
      },
    });
    const d = draftKnowledgeFromEvidence([scan], "Image");
    expect(d.what_it_is).toBe("Image: a firmware image");
    expect(d.what_it_does).toBe("No evidence describes what it does yet.");
    expect(d.how_it_works).toBe(
      '1 region found by signature scan\n0x40 +1024 bytes: "squashfs": "SquashFS file system"',
    );
    expect(d.gaps).toEqual([
      "inspect_firmware_regions: region sizes are as the scanner reported them and were not validated",
      "what it does",
    ]);
    expect(d.sources.map((source) => source.evidence_id)).toEqual([id("9")]);
  });
});
