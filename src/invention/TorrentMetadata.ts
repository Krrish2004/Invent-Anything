// BitTorrent v1 hashes the original encoded info dictionary, including unknown keys.
// Bound nesting and allocations independently of the HTTP body limit.
export function readTorrentInfo(bytes: Buffer) {
  let position = 0,
    remaining = 100000;
  let raw: Buffer | undefined;
  const invalid = (): never => {
    throw new Error("Invalid or over-complex torrent metadata.");
  };
  const integer = (delimiter: number) => {
    const start = position;
    while (bytes[position] !== delimiter) {
      const digit = bytes[position++];
      if (
        digit === undefined ||
        position - start > 17 ||
        !(
          (digit >= 48 && digit <= 57) ||
          (digit === 45 && position === start + 1 && delimiter === 101)
        )
      )
        invalid();
    }
    const value = bytes.toString("ascii", start, position++);
    const n = Number(value);
    if (!Number.isSafeInteger(n) || String(n) !== value) invalid();
    return n;
  };
  const string = () => {
    const length = integer(58);
    const start = position;
    if (length > bytes.length - position) invalid();
    position += length;
    return bytes.subarray(start, position);
  };
  function read(depth: number): unknown {
    if (depth > 32 || --remaining < 0) invalid();
    switch (bytes[position]) {
      case 105:
        position++;
        return integer(101);
      case 108: {
        position++;
        const list: unknown[] = [];
        while (bytes[position] !== 101) list.push(read(depth + 1));
        position++;
        return list;
      }
      case 100: {
        position++;
        const fields: Record<string, unknown> = Object.create(null);
        let previous: Buffer | undefined;
        while (bytes[position] !== 101) {
          const key = string();
          if (previous && previous.compare(key) >= 0) invalid();
          previous = key;
          const name = key.toString("utf8");
          const start = position;
          fields[name] = read(depth + 1);
          if (depth === 0 && name === "info")
            raw = bytes.subarray(start, position);
        }
        position++;
        return fields;
      }
      default:
        return string();
    }
  }
  const decoded = read(0);
  if (position !== bytes.length || !raw) return invalid();
  return { decoded, raw };
}
