const QUOTED_INCLUDE = /^[ \t]*#[ \t]*include[ \t]+"([^"\n]+)"/gmu;

/** The quoted `#include "x.h"` specifiers of C text; `<...>` includes name system headers and are left out. */
export const cSpecifiers = (text: string): string[] => [
  ...new Set([...text.matchAll(QUOTED_INCLUDE)].map((hit) => hit[1] ?? "")),
];

const joinNormalized = (dir: string, specifier: string): string | null => {
  const out: string[] = [];
  for (const part of [...dir.split("/"), ...specifier.split("/")]) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.pop() === undefined) return null;
    } else out.push(part);
  }
  return out.length === 0 ? null : out.join("/");
};

/**
 * Files an include may name, in order: beside the including file, then under `src/`, `arch/`,
 * and `drivers/` when enabled by the kernel Makefile. A header also brings its `.c` sibling,
 * which holds the code the header declares.
 */
export const cCandidates = (
  fromFile: string,
  specifier: string,
  driversIncluded = false,
): string[] => {
  const dir = fromFile.slice(0, Math.max(fromFile.lastIndexOf("/"), 0));
  const roots = [dir, "src", "arch", ...(driversIncluded ? ["drivers"] : [])];
  const headers = roots.map((root) => joinNormalized(root, specifier));
  const found = headers.flatMap((path) => (path === null ? [] : [path]));
  const siblings = found
    .filter((path) => path.endsWith(".h"))
    .map((path) => `${path.slice(0, -2)}.c`);
  return [...new Set([...found, ...siblings])];
};
