import { z } from "zod";
import * as P from "../localPath.js";

/** REA's file inspectors that need nothing but a path; a target gather may run them. */
export const GATHER_FILE_INSPECTORS = [
  "inspect_kernel_module",
  "inspect_kernel_build_config",
  "inspect_devicetree",
  "inspect_elf_notes",
] as const;

/** The name of one of REA's path-only file inspectors. */
export type GatherFileInspector = (typeof GATHER_FILE_INSPECTORS)[number];

const definitionName = z
  .string()
  .regex(
    /^[A-Za-z_][A-Za-z0-9_]{0,126}\*?$/u,
    "must be a C identifier of at most 127 characters, with an optional trailing *",
  );

/** The gather request fields added in v20, to spread into the request's strict object. */
export const gatherExtraFields = {
  header: P.absoluteLocalPathStringSchema
    .exactOptional()
    .describe(
      "Absolute path of a C header to draft constants and structure layouts from; it may lie outside the workspace.",
    ),
  names: z
    .array(definitionName)
    .min(1)
    .max(64)
    .exactOptional()
    .describe(
      "With header: the macro, enumerator, enum, struct, union and typedef names to keep; a trailing * matches a prefix.",
    ),
  evidence_ids: z
    .array(z.string().regex(/^ev_[a-f0-9]{64}$/u))
    .min(1)
    .max(32)
    .exactOptional()
    .describe(
      "With evidence_bundle: the Evidence ids to draft from and cite; the other records of the bundle are left out.",
    ),
  operations: z
    .array(z.enum(GATHER_FILE_INSPECTORS))
    .min(1)
    .max(GATHER_FILE_INSPECTORS.length)
    .exactOptional()
    .describe(
      "With target: REA file inspectors to run on the target after inspect_artifact.",
    ),
};

const gatherExtrasSchema = z.strictObject(gatherExtraFields);

/** The v20 fields as a parsed gather request carries them. */
export type InventionGatherExtras = z.output<typeof gatherExtrasSchema>;

/** The fields of a parsed gather request that the cross-field rule reads. */
interface GatherRequestInputs {
  readonly target?: string | undefined;
  readonly evidence_bundle?: string | undefined;
  readonly source?: string | undefined;
  readonly header?: string | undefined;
  readonly names?: readonly string[] | undefined;
  readonly evidence_ids?: readonly string[] | undefined;
  readonly operations?: readonly string[] | undefined;
  readonly prior_art: boolean;
}

/** One refusal of the cross-field rule, shaped for a Zod issue. */
interface GatherRequestProblem {
  readonly message: string;
  readonly path: readonly string[];
}

const ONE_INPUT =
  "Give exactly one of target, evidence_bundle, source and header, or none of them with prior_art.";

/** Each selecting field with the input it belongs to. */
const PARTNERS = [
  ["names", "header"],
  ["evidence_ids", "evidence_bundle"],
  ["operations", "target"],
] as const;

const listedTwice = (values: readonly string[]): string | undefined =>
  values.find((value, index) => values.indexOf(value) !== index);

/** The first cross-field problem of a parsed gather request, or undefined when its fields fit together. */
export const gatherRequestProblem = (
  request: GatherRequestInputs,
): GatherRequestProblem | undefined => {
  const { target, evidence_bundle, source, header } = request;
  const given = [target, evidence_bundle, source, header].filter(
    (input) => input !== undefined,
  ).length;
  if (given > 1 || (given === 0 && !request.prior_art))
    return { message: ONE_INPUT, path: [] };
  for (const [field, partner] of PARTNERS)
    if (request[field] !== undefined && request[partner] === undefined)
      return { message: `${field} needs ${partner}.`, path: [field] };
  for (const [field] of PARTNERS) {
    const value = listedTwice(request[field] ?? []);
    if (value !== undefined)
      return { message: `${field} lists ${value} twice.`, path: [field] };
  }
  return undefined;
};
