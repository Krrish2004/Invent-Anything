import type {
  CHeaderEnum,
  CHeaderFacts,
  CHeaderMacro,
  CHeaderStruct,
  CHeaderTypedef,
} from "./inventionCHeader.js";

/** An enum of a selection. */
interface SelectedEnum {
  readonly enumeration: CHeaderEnum;
  /** The names of the enumerators to show; undefined shows them all. */
  readonly only: ReadonlySet<string> | undefined;
}

/** The definitions of a header that a draft states, each list in the order the extractor gives. */
export interface HeaderSelection {
  readonly macros: readonly CHeaderMacro[];
  readonly enums: readonly SelectedEnum[];
  readonly structs: readonly CHeaderStruct[];
  readonly typedefs: readonly CHeaderTypedef[];
  /** The names that fit nothing in the header. */
  readonly unmatched: readonly string[];
  /** How many definitions there are to state: every enum, struct, union and typedef, every macro with a text, and the selected macros without one. */
  readonly total: number;
}

/** Tells whether a name is wanted, and remembers which patterns found one. */
interface Wanted {
  readonly has: (name: string | null) => boolean;
  /** The patterns that fit none of the names asked about. */
  readonly unused: () => string[];
}

const fits = (pattern: string, name: string): boolean =>
  pattern.endsWith("*")
    ? name.startsWith(pattern.slice(0, -1))
    : name === pattern;

/**
 * The names that patterns select. A pattern is an identifier, or the start of one followed by `*`.
 * Without patterns every definition is wanted, also one without a name.
 */
const wantedBy = (patterns: readonly string[]): Wanted => {
  const found = new Set<string>();
  const has = (name: string | null): boolean => {
    if (patterns.length === 0) return true;
    if (name === null) return false;
    const hits = patterns.filter((pattern) => fits(pattern, name));
    for (const hit of hits) found.add(hit);
    return hits.length > 0;
  };
  return { has, unused: () => patterns.filter((one) => !found.has(one)) };
};

type Layout = CHeaderStruct | CHeaderTypedef;

/** A struct or a union that a type holds by value: named with its keyword, and not behind a pointer. */
const BY_VALUE = /\b(?:struct|union) \w+\b(?! ?\*)/gu;
/** An identifier. */
const WORD = /[A-Za-z_]\w*/gu;

/** How a declaration names the type a layout defines: `struct tag`, or the typedef name. */
const keyOf = (layout: Layout): string | null => {
  if (!("fields" in layout)) return layout.name;
  const { kind, name, aliased } = layout;
  return name === null || aliased === true ? name : `${kind} ${name}`;
};

/** The texts a layout is written with, apart from the names of its members: types, array bounds, bit-field widths and attributes. */
const textsOf = (layout: Layout): string[] => {
  if (!("fields" in layout)) return [layout.text];
  const members = layout.fields.flatMap((field) => [
    field.type,
    field.array ?? "",
    field.bits ?? "",
  ]);
  return [...members, layout.attributes ?? ""];
};

/**
 * The chosen layouts with every layout of the header that they hold by value, and so on from each
 * one found: a layout is no use without the layouts inside it. A member names such a layout by
 * `struct tag` or `union tag` without a star, or its whole type is a typedef name.
 */
const withEmbedded = (
  layouts: readonly Layout[],
  chosen: readonly Layout[],
): Set<Layout> => {
  const index = new Map<string, Layout[]>();
  for (const layout of layouts) {
    const key = keyOf(layout);
    const known = key === null ? undefined : index.get(key);
    if (known !== undefined) known.push(layout);
    else if (key !== null) index.set(key, [layout]);
  }
  const all = new Set(chosen);
  const queue = [...chosen];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const types = textsOf(next).flatMap((text) => [
      text,
      ...(text.match(BY_VALUE) ?? []),
    ]);
    for (const layout of types.flatMap((type) => index.get(type) ?? [])) {
      if (all.has(layout)) continue;
      all.add(layout);
      queue.push(layout);
    }
  }
  return all;
};

/** The identifiers that layouts are written with. A macro or an enumerator among them is needed to read the layouts: an array bound, a bit-field width, an attribute. */
const wordsOf = (layouts: Iterable<Layout>): Set<string> => {
  const words = new Set<string>();
  for (const layout of layouts)
    for (const word of textsOf(layout).join(" ").match(WORD) ?? [])
      words.add(word);
  return words;
};

/** An enum that is wanted by its name is selected whole; one with wanted enumerators shows only those. */
const enumOf = (
  enumeration: CHeaderEnum,
  wants: (name: string | null) => boolean,
): SelectedEnum[] => {
  const whole = wants(enumeration.name);
  const named = enumeration.enumerators.filter(({ name }) => wants(name));
  if (whole) return [{ enumeration, only: undefined }];
  if (named.length === 0) return [];
  return [{ enumeration, only: new Set(named.map(({ name }) => name)) }];
};

/**
 * The definitions of a header that `names` select; without names, all that state something. A
 * macro, a typedef, a struct or a union is selected by its name, and an enum by its name or by
 * some of its enumerators, which are then the only ones shown. Selected too: every layout that a
 * selected layout holds by value, and every macro, enum and enumerator that a selected layout is
 * written with. A macro without a text states nothing, so only names select it.
 */
export const selectHeaderDefinitions = (
  facts: CHeaderFacts,
  names: readonly string[],
): HeaderSelection => {
  const wanted = wantedBy(names);
  const layouts: readonly Layout[] = [...facts.structs, ...facts.typedefs];
  const chosen = withEmbedded(
    layouts,
    layouts.filter((layout) => wanted.has(layout.name)),
  );
  const written = wordsOf(chosen);
  const wants = (name: string | null): boolean =>
    wanted.has(name) || (name !== null && written.has(name));
  const stating = facts.macros.filter((macro) => macro.text !== "");
  const named = names.length === 0 ? stating : facts.macros;
  const macros = named.filter((macro) => wants(macro.name));
  const enums = facts.enums.flatMap((one) => enumOf(one, wants));
  const silent = macros.filter((macro) => macro.text === "").length;
  return {
    macros,
    enums,
    structs: facts.structs.filter((struct) => chosen.has(struct)),
    typedefs: facts.typedefs.filter((typedef) => chosen.has(typedef)),
    unmatched: wanted.unused(),
    total: stating.length + silent + facts.enums.length + layouts.length,
  };
};
