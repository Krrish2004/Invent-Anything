import { devicetreeSchema, type Devicetree } from "../firmware/devicetree.js";
import {
  gpuCodeObjectsObjectSchema,
  gpuCodeObjectsPartialSchema,
  type GpuKernel,
  type GpuObject,
} from "../gpu/gpuCodeObjects.js";
import {
  counted,
  listed,
  plainOrQuoted,
  quoted,
  type PayloadDigest,
  type PayloadDigests,
} from "./inventionEvidenceDigest.js";

const TREE = "inspect_devicetree";
const GPU = "inspect_gpu_code_objects";
// With the alias, reservation and count lines the works list stays inside the 40 lines of one digest.
const NODE_LIMIT = 24;
const KERNEL_LIMIT = 24;
const ALIAS_LIMIT = 16;
const NAME_LIMIT = 8;
const LABEL_LIMIT = 64;
const PATH_LIMIT = 96;
const SYMBOL_LIMIT = 96;
const TEXT_LIMIT = 160;
const BOOTARGS_LIMIT = 400;
// The characters the devicetree specification allows in node names, and the path separator.
const NODE_PATH = /^[\w,.+@/-]{1,96}$/u;
const NOT_A_DRIVER =
  "This evidence describes GPU compute code that an application carries (CUDA, HIP); it says nothing about a graphics driver or its registers.";
const INTERRUPTED = `${GPU}: the inspection was interrupted; the file's identity is unverified and the kernels and objects listed may be incomplete`;

type TreeNode = Devicetree["nodes"][number];

/** The base and the size of one register block or memory reservation. */
interface Span {
  readonly address: string | null;
  readonly size: string | null;
}

/** A node path: bare when it holds node name characters only, quoted otherwise. */
const pathText = (path: string): string =>
  NODE_PATH.test(path) ? path : quoted(path, PATH_LIMIT);

/** The strings that are not empty, each quoted. */
const labels = (strings: readonly string[] | null | undefined): string[] =>
  (strings ?? []).flatMap((text) =>
    text === "" ? [] : [quoted(text, LABEL_LIMIT)],
  );

/** One line `<lead>: "<text>"` when the payload holds the text. */
const textLine = (
  lead: string,
  text: string | null,
  limit = TEXT_LIMIT,
): string[] =>
  text === null || text === "" ? [] : [`${lead}: ${quoted(text, limit)}`];

/** One line `<lead>: <first entries>`, or no line when there is no entry. */
const line = (
  lead: string,
  entries: readonly string[],
  limit: number,
): string[] =>
  entries.length === 0 ? [] : [`${lead}: ${listed(entries, limit)}`];

/** `<address> +<size>`; the size is left out when the parent declares no size cells. */
const span = ({ address, size }: Span): string => {
  const base = address === null ? "?" : plainOrQuoted(address);
  return size === null ? base : `${base} +${plainOrQuoted(size)}`;
};

/** What the inspector derived from one property of a node. */
const derived = (node: TreeNode, name: string) =>
  node.properties.find((property) => property.name === name)?.derived;

/** `<path>: compatible "a", "b"; reg 0x1000 +0x100`, or no line for a node that has neither. */
const deviceLine = (node: TreeNode): string[] => {
  const names = labels(derived(node, "compatible")?.strings);
  const blocks = (derived(node, "reg")?.reg ?? []).map(span);
  const compatible = `compatible ${listed(names, NAME_LIMIT)}`;
  const reg = `reg ${listed(blocks, NAME_LIMIT)}`;
  const facts = [
    ...(names.length === 0 ? [] : [compatible]),
    ...(blocks.length === 0 ? [] : [reg]),
  ];
  if (facts.length === 0) return [];
  return [`${pathText(node.path)}: ${facts.join("; ")}`];
};

const devicetree: PayloadDigest = (payload) => {
  const parsed = devicetreeSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const { nodes, references, reservations, summary } = parsed.data;
  // The root's compatible strings name the board: the summary states them.
  const devices = nodes.flatMap((node) =>
    node.parent === null ? [] : deviceLine(node),
  );
  const aliases = summary.aliases.map(({ name, path }) => {
    const target = path === null ? "(not decoded)" : pathText(path);
    return `${plainOrQuoted(name)} -> ${target}`;
  });
  const dangling = references.filter(({ target }) => target === null).length;
  const partial = `${TREE}: only ${NODE_LIMIT} of ${devices.length} nodes with a compatible or a reg are drafted`;
  const unresolved = `${TREE}: ${counted(dangling, "phandle reference")} with no target node`;
  return {
    shape: "flattened devicetree",
    does: [
      ...textLine("board model", summary.model),
      ...line("board compatible", labels(summary.compatible), NAME_LIMIT),
      ...textLine("bootargs", summary.bootargs, BOOTARGS_LIMIT),
      ...textLine("stdout-path", summary.stdout_path),
    ],
    works: [
      ...devices.slice(0, NODE_LIMIT),
      ...line("aliases", aliases, ALIAS_LIMIT),
      ...line("memory reservations", reservations.map(span), NAME_LIMIT),
      `devicetree nodes: ${nodes.length}`,
    ],
    gaps: [
      ...(devices.length > NODE_LIMIT ? [partial] : []),
      ...(dangling === 0 ? [] : [unresolved]),
    ],
  };
};

/** `2 cubin (targets: sm_75, sm_80)` for each kind, in the order the kinds first appear. */
const objectKinds = (objects: readonly GpuObject[]): string[] => {
  const kinds = [...new Set(objects.map((object) => object.kind))];
  return kinds.map((kind) => {
    const rows = objects.filter((object) => object.kind === kind);
    const targets = rows.flatMap(({ target }) =>
      target === null || target === "" ? [] : [plainOrQuoted(target)],
    );
    const distinct = listed([...new Set(targets)], NAME_LIMIT);
    const where = distinct === "" ? "" : ` (targets: ${distinct})`;
    return `${rows.length} ${kind}${where}`;
  });
};

/** `"vector_add" (3 parameters)` for each kernel; the count is left out when it is not known. */
const kernelEntries = (kernels: readonly GpuKernel[]): string[] =>
  kernels.map(({ name, parameter_count: count }) => {
    const size = count === null ? "" : ` (${counted(count, "parameter")})`;
    return `${quoted(name, SYMBOL_LIMIT)}${size}`;
  });

/** What an interrupted inspection kept: its lines without a shape, because the file was never verified. */
const gpuPartial: PayloadDigest = (payload) => {
  const parsed = gpuCodeObjectsPartialSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const { kernels, objects } = parsed.data;
  const lead = counted(kernels.length, "GPU kernel");
  return {
    does: line(lead, kernelEntries(kernels), KERNEL_LIMIT),
    works: line("GPU objects by kind", objectKinds(objects), NAME_LIMIT),
    gaps: [INTERRUPTED, NOT_A_DRIVER],
  };
};

const gpuObjects: PayloadDigest = (payload) => {
  const parsed = gpuCodeObjectsObjectSchema.safeParse(payload);
  if (!parsed.success) return gpuPartial(payload);
  const { analysis, coverage, format, kernels, objects } = parsed.data;
  const { discovery, payloads } = coverage;
  const none = `${GPU}: no GPU code object was found (discovery ${discovery})`;
  if (objects.length === 0)
    return { does: [], works: [], gaps: [none, NOT_A_DRIVER] };
  const entries = kernelEntries(kernels);
  const sections = counted(coverage.examined_sections, "section");
  const unnamed = coverage.unknown_section_names;
  const covered = `GPU code coverage: discovery ${discovery}, payloads ${payloads}, ${sections} examined, ${unnamed} with an unknown name`;
  return {
    shape: "GPU code objects inside an application",
    does: line(counted(kernels.length, "GPU kernel"), entries, KERNEL_LIMIT),
    works: [
      ...line("GPU objects by kind", objectKinds(objects), NAME_LIMIT),
      `GPU code format: ${format}; analysis level: ${analysis}`,
      covered,
    ],
    gaps: [NOT_A_DRIVER],
  };
};

/** Digests of the device records: a flattened devicetree, and the GPU code objects an application carries. */
export const DEVICE_DIGESTS = {
  inspect_devicetree: devicetree,
  inspect_gpu_code_objects: gpuObjects,
} satisfies PayloadDigests;
