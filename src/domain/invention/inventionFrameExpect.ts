import { err, ok, type Result } from "../result.js";

/** Characters of a refused line that an error quotes. */
const QUOTE_CUT = 80;
/** Largest value of a color channel, and so the largest tolerance. */
const CHANNEL_MAX = 255;

interface Located {
  /** The 1-based line of the check in its file. */
  readonly line: number;
}

interface SizeCheck extends Located {
  readonly kind: "size";
  readonly width: number;
  readonly height: number;
}

interface PixelCheck extends Located {
  readonly kind: "pixel";
  readonly x: number;
  readonly y: number;
  readonly color: number;
}

interface RectCheck extends Located {
  readonly kind: "rect";
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: number;
}

interface CountCheck extends Located {
  readonly kind: "count";
  readonly color: number;
  readonly min: number;
  readonly max?: number;
}

interface Sha256Check extends Located {
  readonly kind: "sha256";
  /** 64 lowercase hex digits. */
  readonly hex: string;
}

/** One check of a frame expectation; a color is the number 0xRRGGBB. */
export type FrameCheck =
  | SizeCheck
  | PixelCheck
  | RectCheck
  | CountCheck
  | Sha256Check;

/** A parsed frame expectation file. */
export interface FrameExpectation {
  /** The name the file is reported under, as in `boot_x.frame:3: ...`. */
  readonly file: string;
  /** Largest difference per color channel that pixel and rect checks allow. */
  readonly tolerance: number;
  readonly checks: readonly FrameCheck[];
}

interface ToleranceLine extends Located {
  readonly kind: "tolerance";
  readonly value: number;
}

type Entry = FrameCheck | ToleranceLine;

/** The entry of a matched line, or why its values are refused. */
type Read = (found: RegExpExecArray, line: number) => Result<Entry, string>;

interface Rule {
  readonly usage: string;
  /** Matches the values after the keyword, joined by single spaces. */
  readonly pattern: RegExp;
  readonly read: Read;
}

const colorOf = (hex: string | undefined): number =>
  Number.parseInt(hex ?? "", 16);

const RULES: Readonly<Record<string, Rule>> = {
  size: {
    usage: "size <width> <height>",
    pattern: /^(\d{1,9}) (\d{1,9})$/u,
    read: (found, line) => {
      const width = Number(found[1]);
      const height = Number(found[2]);
      return ok({ kind: "size", line, width, height });
    },
  },
  pixel: {
    usage: "pixel <x> <y> <rrggbb>",
    pattern: /^(\d{1,9}) (\d{1,9}) ([0-9a-fA-F]{6})$/u,
    read: (found, line) => {
      const x = Number(found[1]);
      const y = Number(found[2]);
      return ok({ kind: "pixel", line, x, y, color: colorOf(found[3]) });
    },
  },
  rect: {
    usage: "rect <x> <y> <width> <height> <rrggbb>",
    pattern: /^(\d{1,9}) (\d{1,9}) (\d{1,9}) (\d{1,9}) ([0-9a-fA-F]{6})$/u,
    read: (found, line) => {
      const x = Number(found[1]);
      const y = Number(found[2]);
      const width = Number(found[3]);
      const height = Number(found[4]);
      const color = colorOf(found[5]);
      if (width === 0 || height === 0)
        return err("rect width and height must be at least 1");
      return ok({ kind: "rect", line, x, y, width, height, color });
    },
  },
  count: {
    usage: "count <rrggbb> <min> [<max>]",
    pattern: /^([0-9a-fA-F]{6}) (\d{1,9})(?: (\d{1,9}))?$/u,
    read: (found, line) => {
      const color = colorOf(found[1]);
      const min = Number(found[2]);
      const max = found[3] === undefined ? undefined : Number(found[3]);
      if (max === undefined && min === 0)
        return err("count with min 0 and no max could never fail");
      if (max === undefined) return ok({ kind: "count", line, color, min });
      if (max < min) return err(`count max ${max} is below min ${min}`);
      return ok({ kind: "count", line, color, min, max });
    },
  },
  sha256: {
    usage: "sha256 <64 hex digits>",
    pattern: /^([0-9a-fA-F]{64})$/u,
    read: (found, line) => {
      const hex = (found[1] ?? "").toLowerCase();
      return ok({ kind: "sha256", line, hex });
    },
  },
  tolerance: {
    usage: "tolerance <0 to 255>",
    pattern: /^(\d{1,9})$/u,
    read: (found, line) => {
      const value = Number(found[1]);
      if (value > CHANNEL_MAX)
        return err(`tolerance must be at most ${CHANNEL_MAX}`);
      return ok({ kind: "tolerance", line, value });
    },
  },
};

const KINDS = Object.keys(RULES).join(", ");

const HASH_HINT =
  "a # may only start a comment line: write a color as six hex digits such as ff0000, and a comment on its own line";

const quoted = (text: string): string => {
  const cut = text.length > QUOTE_CUT;
  return JSON.stringify(cut ? `${text.slice(0, QUOTE_CUT)}...` : text);
};

/** One trimmed line that is neither blank nor a comment, as a check or the tolerance. */
const readLine = (text: string, line: number): Result<Entry, string> => {
  const [kind = "", ...values] = text.split(/\s+/u);
  const rule = Object.hasOwn(RULES, kind) ? RULES[kind] : undefined;
  if (rule === undefined)
    return err(`unknown check ${quoted(kind)}: write one of ${KINDS}`);
  const found = rule.pattern.exec(values.join(" "));
  if (found !== null) return rule.read(found, line);
  if (text.includes("#")) return err(HASH_HINT);
  return err(`expected "${rule.usage}" but the line is ${quoted(text)}`);
};

/**
 * Parse the text of a frame expectation file, used as `tests/boot_<name>.frame`: what a boot test
 * expects the display to show. One check per line; blank lines and lines starting with `#` are
 * ignored. Numbers are whole, and a color is six hex digits with no `#` before them:
 *
 *     size <width> <height>                    the frame has exactly this size
 *     pixel <x> <y> <rrggbb>                   the pixel has this color
 *     rect <x> <y> <width> <height> <rrggbb>   every pixel inside has this color
 *     count <rrggbb> <min> [<max>]             how many pixels have exactly this color
 *     sha256 <hex>                             the digest of the raw pixel bytes
 *     tolerance <n>                            at most once: the largest difference per color
 *                                              channel that pixel and rect allow (default 0)
 *
 * `file` is the name the file is reported under: an error reads `file:line: message` and names the
 * first bad line. An expectation with no check is refused, because it could never fail; so are a
 * rect with no area and a count with min 0 and no max.
 */
export const parseFrameExpectation = (
  text: string,
  file: string,
): Result<FrameExpectation, string> => {
  const checks: FrameCheck[] = [];
  let tolerance: ToleranceLine | undefined;
  for (const [index, raw] of text.split("\n").entries()) {
    const content = raw.trim();
    if (content === "" || content.startsWith("#")) continue;
    const entry = readLine(content, index + 1);
    if (!entry.ok) return err(`${file}:${index + 1}: ${entry.error}`);
    const { value } = entry;
    if (value.kind !== "tolerance") {
      checks.push(value);
      continue;
    }
    if (tolerance !== undefined)
      return err(
        `${file}:${value.line}: tolerance is given twice (first on line ${tolerance.line})`,
      );
    tolerance = value;
  }
  if (checks.length === 0)
    return err(`${file}: no check found: the expectation could never fail`);
  return ok({ file, tolerance: tolerance?.value ?? 0, checks });
};
