import { posix } from "node:path";
import { z } from "zod";

// This file may import only zod and node:path. inventionExistingSource.ts takes the schema below
// as a member of its union and inventionLedger.ts imports that file, so an import of the ledger
// (or of anything that imports it) here would be a cycle.

/** The workspace folder for imports: `imports/<name>/` holds read-only copies of the built files of another nested invention. */
export const IMPORTS_DIR = "imports";

// One folder name that is also one safe word in a Makefile and in an include path.
const NAME = /^[A-Za-z0-9_]{1,64}$/u;

/** An import: the copies under `imports/<name>/`, which the parent invention writes from the nested invention of that name. */
export const inventionImportSourceSchema = z.strictObject({
  kind: z.literal("import"),
  name: z.string().regex(NAME),
});

/** Inferred type of {@link inventionImportSourceSchema}. */
export type InventionImportSource = z.infer<typeof inventionImportSourceSchema>;

/**
 * True for a path inside an import folder: `imports/<name>/<anything>`, where the name fits the
 * rule of the schema. The path is read posix-normalized, so `./imports/mm/a.h` counts and
 * `imports/mm/../../src/a.c` does not. False for `imports/mm` itself, for a file directly under
 * `imports/`, for an absolute path and for `src/imports/mm/a.h`.
 */
export const isImportPath = (path: string): boolean => {
  const [dir, name, inside] = posix.normalize(path).split("/");
  return (
    dir === IMPORTS_DIR &&
    name !== undefined &&
    NAME.test(name) &&
    inside !== undefined &&
    inside !== ""
  );
};
