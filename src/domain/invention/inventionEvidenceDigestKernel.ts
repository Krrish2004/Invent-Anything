import { ELF_NOTE_TYPE_NAMES, elfNotesSchema } from "../native/elfNotes.js";
import { kernelBuildConfigSchema } from "../native/kernelBuildConfig.js";
import {
  kernelModuleSchema,
  type KernelModule,
} from "../native/kernelModule.js";
import {
  counted,
  listed,
  plainOrQuoted,
  quoted,
  type PayloadDigest,
  type PayloadDigests,
} from "./inventionEvidenceDigest.js";

const MODULE = "inspect_kernel_module";
const IMAGE = "inspect_kernel_build_config";
const MODINFO_KEYS = [
  "description",
  "license",
  "author",
  "version",
  "name",
] as const;
const VALUE_LIMIT = 4;
const NAME_LIMIT = 8;
const ALIAS_LIMIT = 16;
const SYMBOL_LIMIT = 40;
// With the status line the works list stays inside the 40 lines of one digest.
const CONFIG_LIMIT = 39;
const RATIONALE_LIMIT = 400;
const UNPROVEN = `${MODULE}: a relocatable ELF without a .modinfo, __versions or .gnu.linkonce.this_module section; nothing shows that it is a kernel module`;

type Section = KernelModule["modinfo"] | KernelModule["versions"];
type NextProbe = NonNullable<KernelModule["next_probe"]>;

const quotedAll = (values: readonly string[]): string[] =>
  values.map((value) => quoted(value));

/** One line `<lead>: <first items>` when there is at least one item. */
const line = (
  lead: string,
  items: readonly string[],
  limit: number,
): string[] => {
  if (items.length === 0) return [];
  return [`${lead}: ${listed(items, limit)}`];
};

/** The names that were kept, each bare when it is one plain word. */
const names = (rows: readonly { readonly name: string | null }[]): string[] =>
  rows.flatMap((row) =>
    row.name === null || row.name === "" ? [] : [plainOrQuoted(row.name)],
  );

/** The probe a payload names next; its rationale is quoted like any payload text. */
const probeText = (next: NextProbe): string =>
  `next probe ${next.operation}: ${quoted(next.rationale, RATIONALE_LIMIT)}`;

/** The non-empty values of one modinfo key, from the entries that were observed. */
const modinfoValues = (report: KernelModule, key: string): string[] =>
  (report.modinfo?.entries ?? []).flatMap((entry) =>
    entry.status === "observed" &&
    entry.key === key &&
    entry.value !== null &&
    entry.value !== ""
      ? [entry.value]
      : [],
  );

const moduleDoes = (report: KernelModule): string[] => {
  const facts = MODINFO_KEYS.flatMap((key) =>
    line(`modinfo ${key}`, quotedAll(modinfoValues(report, key)), VALUE_LIMIT),
  );
  const modules = modinfoValues(report, "depends")
    .flatMap((value) => value.split(","))
    .map((name) => name.trim())
    .filter((name) => name !== "")
    .map(plainOrQuoted);
  const aliases = quotedAll(modinfoValues(report, "alias"));
  const needs = counted(modules.length, "module");
  const binds = counted(aliases.length, "device alias", "device aliases");
  return [
    ...facts,
    ...line(`depends on ${needs}`, modules, NAME_LIMIT),
    ...line(`binds ${binds}`, aliases, ALIAS_LIMIT),
  ];
};

const sectionLine = (
  name: string,
  section: KernelModule["init_text"],
): string[] => {
  if (section === null || section.status === "unknown") return [];
  const size =
    section.bytes === null ? "" : ` (${counted(section.bytes, "byte")})`;
  return [`${name}: ${section.status}${size}`];
};

const moduleWorks = (report: KernelModule): string[] => {
  const vermagic = quotedAll(modinfoValues(report, "vermagic"));
  const symbols = names(report.versions?.entries ?? []);
  const tables = names(report.ksymtab?.sections ?? []);
  const imports = counted(symbols.length, "kernel symbol");
  const signature = report.signature?.status;
  return [
    ...line("modinfo vermagic", vermagic, VALUE_LIMIT),
    ...line(`imports ${imports}`, symbols, SYMBOL_LIMIT),
    ...line("export sections", tables, NAME_LIMIT),
    ...sectionLine(".init.text", report.init_text),
    ...sectionLine(".exit.text", report.exit_text),
    ...(signature === undefined ? [] : [`signature trailer: ${signature}`]),
  ];
};

/** A metadata section the inspector found but could not read. */
const unread = (name: string, section: Section): string[] => {
  if (section === null) return [];
  if (section.status !== "malformed" && section.status !== "unsupported")
    return [];
  const why = section.reason === null ? "" : ` (${section.reason})`;
  return [`${MODULE}: the ${name} section is ${section.status}${why}`];
};

/** One gap for the modinfo entries whose key or value was left out of the payload. */
const omitted = (report: KernelModule): string[] => {
  const entries = (report.modinfo?.entries ?? []).filter(
    (entry) => entry.omitted_fields.length > 0,
  );
  if (entries.length === 0) return [];
  const keys = [...new Set(names(entries.map(({ key }) => ({ name: key }))))];
  const count = counted(entries.length, ".modinfo entry", ".modinfo entries");
  const where = listed(keys, NAME_LIMIT);
  const named = keys.length === 0 ? "" : ` (keys: ${where})`;
  const gap = `${MODULE}: a key or a value was too long to keep in ${count}${named}`;
  return [gap];
};

const isModule = (report: KernelModule): boolean =>
  [report.modinfo, report.versions, report.this_module].some(
    (section) => section?.status === "present",
  );

/** Why a payload that is not an applicable module states no fact. */
const notModule = (report: KernelModule): string => {
  if (report.compression === null)
    return `${MODULE}: not a loadable kernel module (ELF type ${report.type_name ?? "unknown"})`;
  const next =
    report.next_probe === null ? "" : `; ${probeText(report.next_probe)}`;
  return `${MODULE}: the file is a compressed container (${report.compression.codec}) that was not decoded${next}`;
};

const kernelModule: PayloadDigest = (payload) => {
  const parsed = kernelModuleSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const report = parsed.data;
  if (report.applicability !== "applicable")
    return { does: [], works: [], gaps: [notModule(report)] };
  const format = report.format === null ? "" : ` (${report.format})`;
  const proven = isModule(report);
  return {
    ...(proven ? { shape: `Linux kernel module${format}` } : {}),
    does: moduleDoes(report),
    works: moduleWorks(report),
    gaps: [
      ...(proven ? [] : [UNPROVEN]),
      ...unread(".modinfo", report.modinfo),
      ...unread("__versions", report.versions),
      ...omitted(report),
    ],
  };
};

const bannerLine = (lead: string, text: string | null): string[] =>
  text === null || text === "" ? [] : [`${lead}: ${quoted(text)}`];

const kernelImage: PayloadDigest = (payload) => {
  const parsed = kernelBuildConfigSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  const { banner, config, next_probe: next } = parsed.data;
  const present = config.status === "present";
  const known = present || banner.status === "present";
  const shown = config.entries.slice(0, CONFIG_LIMIT);
  const options = counted(config.option_count, "option");
  const status = `embedded config: ${config.status}, ${options}`;
  const why = config.reason === null ? "" : ` (${config.reason})`;
  const unset = `${IMAGE}: the embedded config is ${config.status}${why}`;
  const partial = `${IMAGE}: only ${shown.length} of ${config.matched_count} CONFIG options are drafted`;
  return {
    ...(known ? { shape: "Linux kernel image" } : {}),
    does: [
      ...bannerLine("kernel version", banner.version),
      ...bannerLine("built by", banner.builder),
      ...bannerLine("compiler", banner.compiler),
    ],
    works: [
      ...(present || shown.length > 0 ? [status] : []),
      ...shown.map(({ name, value }) =>
        value === null ? `${name} is not set` : `${name}=${quoted(value)}`,
      ),
    ],
    gaps: [
      ...(next === null ? [] : [`${IMAGE}: ${probeText(next)}`]),
      ...(present ? [] : [unset]),
      ...(shown.length < config.matched_count ? [partial] : []),
    ],
  };
};

const elfNotes: PayloadDigest = (payload) => {
  const parsed = elfNotesSchema.safeParse(payload);
  if (!parsed.success) return undefined;
  // PT_NOTE and SHT_NOTE can both list one note; its file offset tells notes apart.
  const { entries } = parsed.data;
  const unique = new Map(entries.map((note) => [note.location.offset, note]));
  const notes = [...unique.values()];
  const ids = notes.flatMap(({ gnu }) =>
    gnu === null || gnu.build_id_hex === null || gnu.build_id_hex === ""
      ? []
      : [`GNU build id: ${plainOrQuoted(gnu.build_id_hex)}`],
  );
  const tags = notes.flatMap(({ gnu }) => {
    const tag = gnu?.abi_tag ?? null;
    if (tag === null) return [];
    const os =
      tag.os_name === null ? `OS ${tag.os}` : plainOrQuoted(tag.os_name);
    return [`GNU ABI tag: ${os} ${tag.major}.${tag.minor}.${tag.subminor}`];
  });
  const counts = ELF_NOTE_TYPE_NAMES.flatMap((type) => {
    const count = notes.filter((note) => note.type_name === type).length;
    return count === 0 ? [] : [`${count} ${type}`];
  });
  const works = [
    ...ids.slice(0, VALUE_LIMIT),
    ...tags.slice(0, VALUE_LIMIT),
    ...line("notes by type", counts, ELF_NOTE_TYPE_NAMES.length),
  ];
  return { does: [], works, gaps: [] };
};

/** Digests of the kernel records: a module, an image's banner and config, and ELF notes. */
export const KERNEL_DIGESTS = {
  inspect_kernel_module: kernelModule,
  inspect_kernel_build_config: kernelImage,
  inspect_elf_notes: elfNotes,
} satisfies PayloadDigests;
