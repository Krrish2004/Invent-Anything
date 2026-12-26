/** One candidate edit on a line. */
export interface Edit {
  readonly operator: string;
  readonly column: number;
  readonly original: string;
  readonly replacement: string;
  readonly line: string;
}

/** The smallest edit between a line and its mutation: where they first differ and the text on each side. */
export const diffEdit = (
  operator: string,
  line: string,
  mutated: string,
): Edit => {
  let start = 0;
  while (
    start < line.length &&
    start < mutated.length &&
    line[start] === mutated[start]
  )
    start += 1;
  let tail = 0;
  while (
    tail < line.length - start &&
    tail < mutated.length - start &&
    line[line.length - 1 - tail] === mutated[mutated.length - 1 - tail]
  )
    tail += 1;
  return {
    operator,
    column: start + 1,
    original: line.slice(start, line.length - tail),
    replacement: mutated.slice(start, mutated.length - tail),
    line: mutated,
  };
};

export const clip = (text: string): string =>
  text.length > 200 ? `${text.slice(0, 199)}…` : text;
