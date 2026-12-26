import type { Evidence } from "../evidence.js";

/** The minimal slice of an Evidence record the draft reads. */
export type DraftRecord = Pick<
  Evidence,
  | "evidence_id"
  | "operation"
  | "predicate_type"
  | "confidence"
  | "limitations"
  | "normalized_result"
> & { readonly subject: { readonly format?: string } | null };

/** What one Evidence record states about its subject, as lines for a draft. */
export interface EvidenceDigest {
  /** What kind of thing the record's subject is. */
  readonly shape?: string;
  /** Lines about what the subject is for. */
  readonly does: readonly string[];
  /** Lines about how the subject is built or bound. */
  readonly works: readonly string[];
  /** What the payload says is missing. */
  readonly gaps: readonly string[];
}

/** Digest one operation's payload; undefined when the payload is not what the operation's schema describes. */
export type PayloadDigest = (payload: unknown) => EvidenceDigest | undefined;

/** Payload digests keyed by Evidence operation name. */
export type PayloadDigests = Readonly<Record<string, PayloadDigest>>;

const QUOTE_LIMIT = 160;
const LABEL_LIMIT = 64;
const LINE_LIMIT = 40;
const FIELD_LIMIT = 12;
const NAME_LIMIT = 8;
// Controls, format characters (direction, zero-width, tags) and line separators: JSON leaves them raw.
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const BARE = /^[\w.-]{1,64}$/u;
const EMPTY: EvidenceDigest = { does: [], works: [], gaps: [] };

const unit = (code: number): string =>
  `\\u${code.toString(16).padStart(4, "0")}`;

/** Every UTF-16 unit of a match as a JSON escape; a tag character is two units. */
const escaped = (text: string): string =>
  Array.from({ length: text.length }, (_, index) =>
    unit(text.charCodeAt(index)),
  ).join("");

/** Cut text read from an analysed artifact to `limit` characters and quote it as one JSON string, so that untrusted text stays data on a single line. */
export const quoted = (text: string, limit = QUOTE_LIMIT): string => {
  const cut = text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
  return JSON.stringify(cut).replace(UNPRINTABLE, escaped);
};

/** A name read from a payload: bare when it is one short plain word, quoted otherwise. */
export const plainOrQuoted = (name: string): string =>
  BARE.test(name) ? name : quoted(name, LABEL_LIMIT);

/** A count with its noun: `1 byte`, `4 bytes`. */
export const counted = (
  count: number,
  noun: string,
  plural = `${noun}s`,
): string => `${count} ${count === 1 ? noun : plural}`;

/** The first `limit` items joined by commas, then how many more there are. */
export const listed = (items: readonly string[], limit: number): string => {
  const shown = items.slice(0, limit).join(", ");
  const rest = items.length - limit;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
};

const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const valueText = (value: unknown): string | undefined => {
  if (typeof value === "string") return quoted(value);
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) return counted(value.length, "item");
  if (!isPlain(value)) return undefined;
  const names = Object.keys(value);
  const shown = names.slice(0, NAME_LIMIT).map(plainOrQuoted).join(", ");
  return names.length > NAME_LIMIT ? `{${shown}, …}` : `{${shown}}`;
};

/** The first top-level fields of a payload that no table digests. */
const topFields = (operation: string, payload: unknown): EvidenceDigest => {
  if (!isPlain(payload)) return EMPTY;
  const fields = Object.entries(payload);
  const works = fields.slice(0, FIELD_LIMIT).flatMap(([key, value]) => {
    const text = valueText(value);
    return text === undefined
      ? []
      : [`${operation} ${plainOrQuoted(key)}: ${text}`];
  });
  if (fields.length <= FIELD_LIMIT) return { does: [], works, gaps: [] };
  const gap = `${operation}: only the first ${FIELD_LIMIT} of ${fields.length} top-level fields are drafted`;
  return { does: [], works, gaps: [gap] };
};

const stated = (line: string): boolean => /\S/u.test(line);

/** Drop blank lines and keep at most 40 lines in each list; one gap says how many were left out. */
const bounded = (digest: EvidenceDigest, name: string): EvidenceDigest => {
  const { shape } = digest;
  const all = {
    does: digest.does.filter(stated),
    works: digest.works.filter(stated),
    gaps: digest.gaps.filter(stated),
  };
  const does = all.does.slice(0, LINE_LIMIT);
  const works = all.works.slice(0, LINE_LIMIT);
  const cut = all.does.length + all.works.length - does.length - works.length;
  const within = cut === 0 && all.gaps.length <= LINE_LIMIT;
  const kept = within ? all.gaps : all.gaps.slice(0, LINE_LIMIT - 1);
  const left = cut + all.gaps.length - kept.length;
  const gaps = within
    ? kept
    : [...kept, `${name}: lines left out of the draft: ${left}`];
  return {
    ...(shape !== undefined && stated(shape) ? { shape } : {}),
    does,
    works,
    gaps,
  };
};

/** Run one digest inside the bounds; undefined when it declines or throws. */
const attempt = (
  name: string,
  digest: () => EvidenceDigest | undefined,
): EvidenceDigest | undefined => {
  try {
    const made = digest();
    return made === undefined ? undefined : bounded(made, name);
  } catch {
    // A digest that throws has met a payload it does not describe.
    return undefined;
  }
};

/** Digest one record with the first table that knows its operation, else by its top-level fields; never throws and never returns a blank line or more than 40 lines in one list. */
export const digestEvidenceRecord = (
  record: DraftRecord,
  tables: readonly PayloadDigests[],
): EvidenceDigest => {
  const name = plainOrQuoted(record.operation);
  const payload: unknown = record.normalized_result;
  const table = tables.find((digests) =>
    Object.hasOwn(digests, record.operation),
  );
  const known = table?.[record.operation];
  const digest =
    known === undefined ? undefined : attempt(name, () => known(payload));
  if (digest !== undefined) return digest;
  const fields = attempt(name, () => topFields(name, payload)) ?? EMPTY;
  if (known === undefined) return fields;
  const tail =
    fields.works.length > 0
      ? "only its top-level fields are drafted"
      : "nothing is drafted from it";
  const gap = `${name}: the payload is not what this operation's schema describes; ${tail}`;
  return { ...fields, gaps: [gap, ...fields.gaps] };
};
