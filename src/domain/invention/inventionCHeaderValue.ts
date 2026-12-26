/** The largest value a 64-bit C integer holds: 2^64 - 1. */
const MAX = (1n << 64n) - 1n;
/** The smallest: -(2^63). */
const MIN = -(1n << 63n);
/** The largest shift count that every 64-bit target defines. */
const MAX_SHIFT = 63n;
/** Above this, a hex, octal or binary literal without a suffix may be unsigned in C. */
const INT_MAX = (1n << 31n) - 1n;
/** Tokens of the longest expression read; it also bounds the depth of the recursion. */
const MAX_TOKENS = 512;

type Token =
  | {
      readonly kind: "number";
      readonly value: bigint;
      readonly unsigned: boolean;
    }
  | { readonly kind: "name"; readonly text: string }
  | { readonly kind: "operator"; readonly text: string };

/** The u, l and ll suffixes of an integer literal, in either order. */
const SUFFIX = /^(?:[uU](?:ll|LL|[lL])?|(?:ll|LL|[lL])[uU]?)?$/u;

/** A literal from its digits and what follows them; undefined for a bad digit or suffix, so for a floating literal too. */
const literal = (digits: string, suffix: string): Token | undefined => {
  if (!SUFFIX.test(suffix)) return undefined;
  const octal = /^0\d/u.test(digits);
  if (octal && !/^[0-7]+$/u.test(digits)) return undefined;
  const value = BigInt(octal ? `0o${digits.slice(1)}` : digits);
  const decimal = /^[1-9]/u.test(digits);
  const unsigned = /[uU]/u.test(suffix) || (!decimal && value > INT_MAX);
  return { kind: "number", value, unsigned };
};

const tokenOf = (found: RegExpExecArray): Token | undefined => {
  const [, digits, suffix = "", name, operator = ""] = found;
  if (digits !== undefined) return literal(digits, suffix);
  if (name !== undefined) return { kind: "name", text: name };
  return { kind: "operator", text: operator };
};

/** The tokens of an expression, or undefined when some text is no token or there are too many. */
const tokenize = (text: string): Token[] | undefined => {
  const source = text.trim();
  const pattern =
    /\s*(?:(0[xX][0-9a-fA-F]+|0[bB][01]+|\d+)([\w.]*)|([A-Za-z_]\w*)|(<<|>>|[-+*%&^|()]|\/))/uy;
  const tokens: Token[] = [];
  while (pattern.lastIndex < source.length) {
    const found = pattern.exec(source);
    if (found === null || tokens.length === MAX_TOKENS) return undefined;
    const token = tokenOf(found);
    if (token === undefined) return undefined;
    tokens.push(token);
  }
  return tokens;
};

/** Binary operators by how tightly they bind, as in C. */
const PRECEDENCE: ReadonlyMap<string, number> = new Map([
  ["*", 6],
  ["/", 6],
  ["%", 6],
  ["+", 5],
  ["-", 5],
  ["<<", 4],
  [">>", 4],
  ["&", 3],
  ["^", 2],
  ["|", 1],
]);

/** A shift or a bit operator: decided only for operands that are not negative. */
const bitwise = (
  operator: string,
  left: bigint,
  right: bigint,
): bigint | undefined => {
  if (left < 0n || right < 0n) return undefined;
  if (operator === "&") return left & right;
  if (operator === "^") return left ^ right;
  if (operator === "|") return left | right;
  if (right > MAX_SHIFT) return undefined;
  return operator === "<<" ? left << right : left >> right;
};

const apply = (
  operator: string,
  left: bigint,
  right: bigint,
): bigint | undefined => {
  if (operator === "*") return left * right;
  if (operator === "+") return left + right;
  if (operator === "-") return left - right;
  if (operator !== "/" && operator !== "%")
    return bitwise(operator, left, right);
  if (right === 0n) return undefined;
  return operator === "/" ? left / right : left % right;
};

interface Context {
  readonly tokens: readonly Token[];
  readonly lookup: (name: string) => bigint | undefined;
  /** True when the expression holds an unsigned literal, so C would wrap a negative value. */
  readonly wraps: boolean;
}

interface Parsed {
  readonly value: bigint;
  /** Index of the first token after the part that was read. */
  readonly next: number;
}

/** A value kept only when C holds it in 64 bits whatever the target is. */
const bounded = (
  context: Context,
  value: bigint | undefined,
  next: number,
): Parsed | undefined => {
  if (value === undefined || value < MIN || value > MAX) return undefined;
  if (value < 0n && context.wraps) return undefined;
  return { value, next };
};

const isOperator = (token: Token | undefined, text: string): boolean =>
  token?.kind === "operator" && token.text === text;

/** A literal, a name the lookup knows, or an expression in parentheses. */
const primary = (context: Context, index: number): Parsed | undefined => {
  const token = context.tokens[index];
  if (token === undefined) return undefined;
  if (token.kind === "number") return bounded(context, token.value, index + 1);
  if (token.kind === "name")
    return bounded(context, context.lookup(token.text), index + 1);
  if (token.text !== "(") return undefined;
  const inner = binary(context, index + 1, 0);
  if (inner === undefined) return undefined;
  if (!isOperator(context.tokens[inner.next], ")")) return undefined;
  return { value: inner.value, next: inner.next + 1 };
};

const unary = (context: Context, index: number): Parsed | undefined => {
  const token = context.tokens[index];
  const minus = isOperator(token, "-");
  if (!minus && !isOperator(token, "+")) return primary(context, index);
  const operand = unary(context, index + 1);
  if (operand === undefined) return undefined;
  const value = minus ? -operand.value : operand.value;
  return bounded(context, value, operand.next);
};

/** Operators that bind at least as tightly as `minimum`, taken left to right. */
const binary = (
  context: Context,
  index: number,
  minimum: number,
): Parsed | undefined => {
  let left = unary(context, index);
  while (left !== undefined) {
    const token = context.tokens[left.next];
    if (token?.kind !== "operator") return left;
    const level = PRECEDENCE.get(token.text);
    if (level === undefined || level < minimum) return left;
    const right = binary(context, left.next + 1, level + 1);
    if (right === undefined) return undefined;
    const value = apply(token.text, left.value, right.value);
    left = bounded(context, value, right.next);
  }
  return left;
};

/**
 * The value of a C integer constant expression, or undefined when it cannot be decided without
 * knowing the target. It never throws. Read: decimal, hex (`0x`), octal (leading `0`) and binary
 * (`0b`) literals with `u`, `l` and `ll` suffixes; names, through `lookup`; parentheses; unary `+`
 * and `-`; and `* / % + - << >> & ^ |` with the precedence of C, left to right. The value is the
 * mathematical one: nothing wraps.
 *
 * Undefined for everything else: `~` and `!` (the value of `~0x0fUL` depends on the width of
 * long), casts, sizeof, `?:`, comparisons, character, string and floating literals, a call, a name
 * the lookup does not know, division or remainder by zero, a shift count below 0 or above 63, a
 * shift or bit operator with a negative operand, text left over, any intermediate or final value
 * below -(2^63) or above 2^64 - 1, and a negative value in an expression that holds an unsigned
 * literal (a `u` suffix, or a hex, octal or binary literal above 2^31 - 1), which C would wrap at
 * a width the target decides.
 */
export const evaluateCInteger = (
  text: string,
  lookup: (name: string) => bigint | undefined,
): bigint | undefined => {
  const tokens = tokenize(text);
  if (tokens === undefined) return undefined;
  const wraps = tokens.some(
    (token) => token.kind === "number" && token.unsigned,
  );
  const parsed = binary({ tokens, lookup, wraps }, 0, 0);
  if (parsed === undefined || parsed.next !== tokens.length) return undefined;
  return parsed.value;
};
