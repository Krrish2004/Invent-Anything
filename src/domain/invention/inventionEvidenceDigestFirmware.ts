import { firmwareResultSchemas } from "../firmware/firmwareAnalysis.js";
import {
  counted,
  listed,
  quoted,
  type PayloadDigest,
  type PayloadDigests,
} from "./inventionEvidenceDigest.js";

const REGIONS = "inspect_firmware_regions";
const EXTRACT = "extract_firmware";
// With the count line the works list stays inside the 40 lines of one digest.
const ROW_LIMIT = 24;
const KIND_LIMIT = 8;
const CONTINUATION_LIMIT = 4;
const LABEL_LIMIT = 64;
const INSTRUCTION_LIMIT = 400;
const MEDIA_TYPE = /^[\w.+-]{1,64}\/[\w.+-]{1,64}$/u;
const UNVALIDATED = `${REGIONS}: region sizes are as the scanner reported them and were not validated`;
const NO_REGION = `${REGIONS}: the signature scan found no region`;

const regionsSchema = firmwareResultSchemas.inspect_firmware_regions;
const extractionSchema = firmwareResultSchemas.extract_firmware;

/** One gap when only the first rows of a list are drafted. */
const cut = (name: string, total: number, rows: string): string[] =>
  total > ROW_LIMIT
    ? [`${name}: only ${ROW_LIMIT} of ${total} ${rows} are drafted`]
    : [];

const firmwareRegions: PayloadDigest = (payload) => {
  const parsed = regionsSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const { regions } = parsed.data;
  // A scan that found nothing does not show that the file is firmware.
  if (regions.length === 0) return { does: [], works: [], gaps: [NO_REGION] };
  const found = `${counted(regions.length, "region")} found by signature scan`;
  const rows = regions.slice(0, ROW_LIMIT).map((region) => {
    const start = `0x${region.offset.toString(16)}`;
    const size = counted(region.reported_size, "byte");
    const signature = quoted(region.signature, LABEL_LIMIT);
    return `${start} +${size}: ${signature}: ${quoted(region.description)}`;
  });
  return {
    shape: "firmware image",
    does: [],
    works: [found, ...rows],
    gaps: [UNVALIDATED, ...cut(REGIONS, regions.length, "regions")],
  };
};

/** A media type as the extractor reported it: bare when well formed, quoted otherwise. */
const mediaType = (type: string | null): string => {
  if (type === null || type === "") return "unknown type";
  return MEDIA_TYPE.test(type) ? type : quoted(type, LABEL_LIMIT);
};

/** `2 unknown-chunk-handler, 1 encrypted-chunk`: the gaps counted by kind, in the order the kinds first appear. */
const byKind = (gaps: readonly { readonly kind: string }[]): string[] => {
  const kinds = [...new Set(gaps.map((gap) => gap.kind))];
  return kinds.map((kind) => {
    const count = gaps.filter((gap) => gap.kind === kind).length;
    return `${count} ${kind}`;
  });
};

const firmwareFiles: PayloadDigest = (payload) => {
  const parsed = extractionSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const report = parsed.data;
  const { coverage, files, extraction_gaps: open } = report;
  const next = report.extraction_continuations;
  const extracted = files.length > 0;
  const bytes = counted(report.published_bytes, "byte");
  const total = `${counted(files.length, "file")} extracted, ${bytes}, coverage ${coverage}`;
  const none = `${EXTRACT}: no file was extracted (coverage ${coverage})`;
  const rows = files.slice(0, ROW_LIMIT).map((file) => {
    const size = counted(file.size, "byte");
    const media = mediaType(file.mime_type);
    return `${quoted(file.relative_path)} (${size}, ${media})`;
  });
  const kinds = listed(byKind(open), KIND_LIMIT);
  const unextracted = `${EXTRACT}: ${counted(open.length, "extraction gap")}: ${kinds}`;
  const steps = next.slice(0, CONTINUATION_LIMIT).map((step, index) => {
    const text = quoted(step.instruction, INSTRUCTION_LIMIT);
    return `${EXTRACT}: continuation ${index + 1} of ${next.length}: ${text}`;
  });
  return {
    // An extraction that published nothing does not show that the file is firmware.
    ...(extracted ? { shape: "firmware image" } : {}),
    does: extracted ? [total] : [],
    works: rows,
    gaps: [
      ...(extracted ? [] : [none]),
      ...cut(EXTRACT, files.length, "extracted files"),
      ...(open.length === 0 ? [] : [unextracted]),
      ...steps,
    ],
  };
};

/** Digests of the firmware records: the regions a signature scan found, and the files an extraction published. */
export const FIRMWARE_DIGESTS = {
  inspect_firmware_regions: firmwareRegions,
  extract_firmware: firmwareFiles,
} satisfies PayloadDigests;
