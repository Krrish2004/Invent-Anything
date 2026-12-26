import type { CHeaderFacts } from "./inventionCHeader.js";
import { nameProblem } from "./inventionRegisterMapWords.js";

/** The options of a register map draft: the device, the header it is drafted from, and the cuts. */
export interface RegisterMapDraftOptions {
  readonly device: string;
  /** The path of the header as a reference, for example refs/virtio_gpu.h. */
  readonly source: string;
  /** The prefix record of the map, an upper-case C name; written only when given. */
  readonly prefix?: string;
  /** A start of the constant names to cut, for example VIRTIO_GPU_. */
  readonly strip?: string;
  /** Starts of the constant names to keep; every constant when the list is empty or absent. */
  readonly names?: readonly string[];
}

/** One constant of the header that can become a value record. */
interface DraftConstant {
  readonly name: string;
  readonly line: number;
  readonly value: bigint;
}

/** The constants of the header in the order of their lines: the object-like macros with a value, and the enumerators with a value, each enumerator at the line of its enum. */
const constantsOf = (facts: CHeaderFacts): DraftConstant[] => {
  const found: DraftConstant[] = [];
  for (const macro of facts.macros) {
    if (macro.params === undefined && macro.value !== undefined)
      found.push({ name: macro.name, line: macro.line, value: macro.value });
  }
  for (const enumeration of facts.enums) {
    for (const enumerator of enumeration.enumerators) {
      if (enumerator.value !== undefined)
        found.push({
          name: enumerator.name,
          line: enumeration.line,
          value: enumerator.value,
        });
    }
  }
  return found.sort((left, right) => left.line - right.line);
};

/** True when the name starts with one of the names to keep; every name passes when the list is empty or absent. */
const kept = (name: string, names: readonly string[] | undefined): boolean =>
  names === undefined ||
  names.length === 0 ||
  names.some((start) => name.startsWith(start));

/** The group and the name of a constant: `strip` is cut when the name starts with it, and the cut is split at its first underscore; a name with no underscore gets the group VALUE. */
const splitOf = (
  name: string,
  strip: string | undefined,
): readonly [string, string] => {
  const cut =
    strip !== undefined && name.startsWith(strip)
      ? name.slice(strip.length)
      : name;
  const at = cut.indexOf("_");
  return at < 0 ? ["VALUE", cut] : [cut.slice(0, at), cut.slice(at + 1)];
};

/** Why a constant is skipped, or undefined for the one that becomes a record: a negative value, a group or a name the map format refuses, or a pair given before. */
const skipReason = (
  group: string,
  name: string,
  value: bigint,
  given: ReadonlySet<string>,
): string | undefined => {
  if (value < 0n) return "the value is negative";
  const bad =
    nameProblem("upper", "GROUP", group) ?? nameProblem("upper", "NAME", name);
  if (bad !== undefined) return bad;
  return given.has(`${group} ${name}`)
    ? "the same group and name was given before"
    : undefined;
};

/**
 * Draft a register map from the constants of a C header: one `value` record per object-like macro
 * and enumerator with a value, in the order of their lines in the header, a `# skipped` comment
 * for every constant the map format refuses, and one comment per named struct or union. The text
 * is a map the parser reads once it holds at least one value, headed by the comment the reviewer
 * reads first. The values are bigints and are written as text, never given to JSON.
 */
export const registerMapDraft = (
  facts: CHeaderFacts,
  options: RegisterMapDraftOptions,
): {
  readonly text: string;
  readonly values: number;
  readonly skipped: number;
  readonly structs: number;
} => {
  const { source } = options;
  const lines = [
    `# Draft from ${source}: review every line. A line that is a register offset becomes a reg record: reg <NAME> <offset> <width> <access> @ ${source}.`,
    `device ${options.device}`,
    ...(options.prefix !== undefined ? [`prefix ${options.prefix}`] : []),
  ];
  const given = new Set<string>();
  let values = 0;
  let skipped = 0;
  for (const constant of constantsOf(facts)) {
    if (!kept(constant.name, options.names)) continue;
    const [group, name] = splitOf(constant.name, options.strip);
    const reason = skipReason(group, name, constant.value, given);
    if (reason !== undefined) {
      lines.push(`# skipped ${constant.name}: ${reason}`);
      skipped += 1;
      continue;
    }
    given.add(`${group} ${name}`);
    const hex = constant.value.toString(16);
    lines.push(`value ${group} ${name} 0x${hex} @ ${source}:${constant.line}`);
    values += 1;
  }
  let structs = 0;
  for (const struct of facts.structs) {
    if (struct.name === null) continue;
    structs += 1;
    lines.push(
      `# struct ${struct.name} at ${source}:${struct.line} has ${struct.fields.length} members: write struct and member records by hand, or keep the host test that includes the header`,
    );
  }
  return { text: `${lines.join("\n")}\n`, values, skipped, structs };
};
