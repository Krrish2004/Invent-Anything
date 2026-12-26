import { describe, expect, it } from "vitest";
import { z } from "zod";
import { gatherInventionKnowledgeInputSchema } from "./inventionAgentRequests.js";
import {
  GATHER_FILE_INSPECTORS,
  gatherExtraFields,
  gatherRequestProblem,
  type GatherFileInspector,
  type InventionGatherExtras,
} from "./inventionGatherFields.js";

const extras = z.strictObject(gatherExtraFields);
const accepts = (input: unknown) => extras.safeParse(input).success;
const evidenceId = (digit: string) => `ev_${digit.repeat(64)}`;
const header = "/usr/include/linux/virtio_gpu.h";
const target = "/work/driver.ko";
const evidence_bundle = "/work/evidence/bundle.json";
const source = "src/ring.c";
const ONE_INPUT =
  "Give exactly one of target, evidence_bundle, source and header, or none of them with prior_art.";

describe("gather extra fields", () => {
  it("parses a request without them to an empty object", () => {
    expect(extras.parse({})).toEqual({});
    expect(accepts({ unknown_field: 1 })).toBe(false);
  });

  it("takes an absolute header and refuses a relative or empty one", () => {
    expect(extras.parse({ header })).toEqual({ header });
    expect(accepts({ header: "linux/virtio_gpu.h" })).toBe(false);
    expect(accepts({ header: "" })).toBe(false);
  });

  it("takes names that are C identifiers, with an optional trailing *", () => {
    const names = ["VIRTIO_GPU_CMD_*", "virtio_gpu_ctrl_hdr", "__le32"];
    expect(extras.parse({ names })).toEqual({ names });
    const bad = ["two words", "VIRTIO_*_CMD", "*", "9lives", "a**", ""];
    for (const name of bad) {
      expect(accepts({ names: [name] })).toBe(false);
    }
  });

  it("bounds names to 1..64 entries and an identifier to 127 characters", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => `NAME_${index}`);
    expect(accepts({ names: many(64) })).toBe(true);
    expect(accepts({ names: many(65) })).toBe(false);
    expect(accepts({ names: [] })).toBe(false);
    expect(accepts({ names: ["a".repeat(127)] })).toBe(true);
    expect(accepts({ names: [`${"a".repeat(127)}*`] })).toBe(true);
    expect(accepts({ names: ["a".repeat(128)] })).toBe(false);
  });

  it("takes 1..32 evidence ids of ev_ and 64 lowercase hex digits", () => {
    const evidence_ids = Array.from(
      { length: 32 },
      (_, index) => `ev_${index.toString(16).padStart(64, "0")}`,
    );
    expect(extras.parse({ evidence_ids })).toEqual({ evidence_ids });
    const more = [...evidence_ids, evidenceId("f")];
    expect(accepts({ evidence_ids: more })).toBe(false);
    expect(accepts({ evidence_ids: [] })).toBe(false);
    const bad = [
      evidenceId("A"),
      evidenceId("g"),
      `ev_${"a".repeat(63)}`,
      `ev_${"a".repeat(65)}`,
      "a".repeat(64),
    ];
    for (const id of bad) {
      expect(accepts({ evidence_ids: [id] })).toBe(false);
    }
  });

  it("takes 1..4 of REA's path-only file inspectors as operations", () => {
    expect(GATHER_FILE_INSPECTORS).toEqual([
      "inspect_kernel_module",
      "inspect_kernel_build_config",
      "inspect_devicetree",
      "inspect_elf_notes",
    ]);
    const operations: GatherFileInspector[] = [...GATHER_FILE_INSPECTORS];
    expect(extras.parse({ operations })).toEqual({ operations });
    expect(accepts({ operations: ["inspect_elf_notes"] })).toBe(true);
    expect(accepts({ operations: [] })).toBe(false);
    expect(accepts({ operations: ["inspect_artifact"] })).toBe(false);
    const five = [...operations, "inspect_elf_notes"];
    expect(accepts({ operations: five })).toBe(false);
  });

  it("types the parsed fields as InventionGatherExtras", () => {
    const parsed: InventionGatherExtras = extras.parse({
      header,
      names: ["virtio_gpu_rect"],
    });
    expect(parsed).toEqual({ header, names: ["virtio_gpu_rect"] });
    expect(parsed).not.toHaveProperty("operations");
  });

  it("describes each field for an agent that reads the MCP schema", () => {
    const { names, evidence_ids, operations } = gatherExtraFields;
    expect(gatherExtraFields.header.description).toBe(
      "Absolute path of a C header to draft constants and structure layouts from; it may lie outside the workspace.",
    );
    expect(names.description).toBe(
      "With header: the macro, enumerator, enum, struct, union and typedef names to keep; a trailing * matches a prefix.",
    );
    expect(evidence_ids.description).toBe(
      "With evidence_bundle: the Evidence ids to draft from and cite; the other records of the bundle are left out.",
    );
    expect(operations.description).toBe(
      "With target: REA file inspectors to run on the target after inspect_artifact.",
    );
    expect(() => z.toJSONSchema(extras)).not.toThrow();
  });
});

describe("gatherRequestProblem", () => {
  const prior_art = false;
  const oneInput = { message: ONE_INPUT, path: [] };

  it("passes each input alone, with or without prior_art", () => {
    const inputs = [{ target }, { evidence_bundle }, { source }, { header }];
    for (const input of inputs) {
      const plain = { ...input, prior_art };
      const withPriorArt = { ...input, prior_art: true };
      expect(gatherRequestProblem(plain)).toBeUndefined();
      expect(gatherRequestProblem(withPriorArt)).toBeUndefined();
    }
  });

  it("refuses two inputs together", () => {
    const pairs = [
      { target, header },
      { evidence_bundle, source },
      { source, header },
      { target, evidence_bundle },
    ];
    for (const pair of pairs) {
      const request = { ...pair, prior_art: true };
      expect(gatherRequestProblem(request)).toEqual(oneInput);
    }
  });

  it("refuses no input unless prior_art is asked for", () => {
    expect(gatherRequestProblem({ prior_art })).toEqual(oneInput);
    expect(gatherRequestProblem({ prior_art: true })).toBeUndefined();
  });

  it("refuses a selecting field without its input", () => {
    const names = { source, names: ["A"], prior_art };
    expect(gatherRequestProblem(names)).toEqual({
      message: "names needs header.",
      path: ["names"],
    });
    const ids = { target, evidence_ids: [evidenceId("a")], prior_art };
    expect(gatherRequestProblem(ids)).toEqual({
      message: "evidence_ids needs evidence_bundle.",
      path: ["evidence_ids"],
    });
    const ops = { header, operations: ["inspect_elf_notes"], prior_art };
    expect(gatherRequestProblem(ops)).toEqual({
      message: "operations needs target.",
      path: ["operations"],
    });
  });

  it("reports only the first problem, in the order of the rules", () => {
    const evidence_ids = [evidenceId("a")];
    const operations = ["inspect_elf_notes"];
    const selecting = { names: ["A"], evidence_ids, operations, prior_art };
    expect(gatherRequestProblem(selecting)).toEqual(oneInput);
    const bySource = { ...selecting, source };
    expect(gatherRequestProblem(bySource)?.path).toEqual(["names"]);
    const byHeader = { ...selecting, header };
    expect(gatherRequestProblem(byHeader)?.path).toEqual(["evidence_ids"]);
    const twice = { header, names: ["A", "A"], operations, prior_art };
    expect(gatherRequestProblem(twice)?.path).toEqual(["operations"]);
  });

  it("refuses a value listed twice", () => {
    const names = { header, names: ["A", "B_*", "A"], prior_art };
    expect(gatherRequestProblem(names)).toEqual({
      message: "names lists A twice.",
      path: ["names"],
    });
    const id = evidenceId("a");
    const ids = { evidence_bundle, evidence_ids: [id, id], prior_art };
    expect(gatherRequestProblem(ids)).toEqual({
      message: `evidence_ids lists ${id} twice.`,
      path: ["evidence_ids"],
    });
    const operations = [
      "inspect_devicetree",
      "inspect_elf_notes",
      "inspect_devicetree",
    ];
    const ops = { target, operations, prior_art };
    expect(gatherRequestProblem(ops)).toEqual({
      message: "operations lists inspect_devicetree twice.",
      path: ["operations"],
    });
  });

  it("passes each selecting field with its input", () => {
    const names = ["VIRTIO_GPU_CMD_*", "virtio_gpu_ctrl_hdr"];
    const byHeader = { header, names, prior_art };
    expect(gatherRequestProblem(byHeader)).toBeUndefined();
    const evidence_ids = [evidenceId("a"), evidenceId("b")];
    const byBundle = { evidence_bundle, evidence_ids, prior_art: true };
    expect(gatherRequestProblem(byBundle)).toBeUndefined();
    const operations = [...GATHER_FILE_INSPECTORS];
    const byTarget = { target, operations, prior_art };
    expect(gatherRequestProblem(byTarget)).toBeUndefined();
  });

  it("takes today's parsed request and the same with the new fields", () => {
    const today = gatherInventionKnowledgeInputSchema.parse({
      workspace: "/tmp/ws",
      node_id: "1",
      prior_art: true,
    });
    expect(gatherRequestProblem(today)).toBeUndefined();
    const tomorrow: typeof today & InventionGatherExtras = {
      ...today,
      names: ["virtio_gpu_rect"],
    };
    expect(gatherRequestProblem(tomorrow)?.path).toEqual(["names"]);
  });
});

describe("gather fields spread into a request schema", () => {
  const request = z
    .strictObject({
      target: z.string().exactOptional(),
      prior_art: z.boolean().default(false),
      ...gatherExtraFields,
    })
    .superRefine((value, ctx) => {
      const problem = gatherRequestProblem(value);
      if (problem !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: problem.message,
          path: [...problem.path],
        });
      }
    });

  it("parses the new fields beside the older ones", () => {
    expect(request.parse({ header, names: ["virtio_gpu_rect"] })).toEqual({
      header,
      names: ["virtio_gpu_rect"],
      prior_art: false,
    });
    expect(request.safeParse({ header, target }).success).toBe(false);
  });

  it("reports the problem as a custom issue at its path", () => {
    const refused = request.safeParse({ target, names: ["A"] });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues).toMatchObject([
      { code: "custom", message: "names needs header.", path: ["names"] },
    ]);
    expect(request.safeParse({}).error?.issues[0]?.message).toBe(ONE_INPUT);
  });
});
