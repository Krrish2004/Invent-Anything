import { createHash } from "node:crypto";
import { err, ok, type Result } from "../result.js";
import { upstreamClosure } from "./inventionBuildAdmission.js";
import {
  inventionImportSourceSchema,
  isImportPath,
  type InventionImportSource,
} from "./inventionImportsSource.js";
import type { InventionLedger, InventionNode } from "./inventionLedger.js";
import { nestedInventions, type NestedLeaf } from "./inventionNested.js";
import {
  nestedDigest,
  nestedProgress,
  type NestedFile,
} from "./inventionNestedDigest.js";
import { nestedFolder } from "./inventionNestedSource.js";
import { inventionStatuses, isUnintegratedSplit } from "./inventionStatus.js";
import { isTestFile } from "./inventionTestDiscovery.js";

// The source schema, IMPORTS_DIR and isImportPath are in inventionImportsSource.ts, which the
// ledger can import; the texts of the briefs are in inventionImportsBrief.ts.

/** The most nested inventions one nested invention may import. */
export const MAX_IMPORTS = 16;

/** The file at the root of an import folder that marks it as a part a Makefile compiles. It is never a copy, and no import set or digest counts it. */
export const IMPORT_MARKER = "Makefile";

// The widest view of an existing source. Code reads a source through it before it looks at the
// kind, so it type-checks whether or not the source union already has the `import` member.
type AnySource = { readonly kind: string };

const isImportSource = (source: AnySource): source is InventionImportSource =>
  source.kind === "import" &&
  "name" in source &&
  typeof source.name === "string";

/** The source as an import when its kind is `import` (and it has a name), else undefined. */
export const asImportSource = (
  source: AnySource,
): InventionImportSource | undefined =>
  isImportSource(source) ? source : undefined;

/** The import a node pins: the existing source of its buildable decision when that is an import. */
export const importSourceOf = (
  node: InventionNode | undefined,
): InventionImportSource | undefined => {
  const decision = node?.decision;
  if (decision?.kind !== "buildable") return undefined;
  const source: AnySource | undefined = decision.existing?.source;
  return source === undefined ? undefined : asImportSource(source);
};

/** The name the import of a nested invention gets: the last segment of its folder when that fits the name rule (`sub/mm` gives `mm`), else undefined. */
export const importNameOf = (path: string): string | undefined => {
  const name = nestedFolder(path).split("/").at(-1) ?? "";
  const fits = inventionImportSourceSchema.shape.name.safeParse(name).success;
  return fits ? name : undefined;
};

/** One import of a nested invention: its name, the provider's node and folder in the parent workspace, and the provider's built files with paths from that folder. */
export interface InventionImportSet {
  readonly name: string;
  readonly node_id: string;
  readonly from: string;
  readonly files: readonly NestedFile[];
}

// A provider and the name its import gets.
interface Named {
  readonly leaf: NestedLeaf;
  readonly name: string;
}

const nestedIn = (
  parent: InventionLedger,
  ids: ReadonlySet<string>,
): NestedLeaf[] =>
  ids.size === 0
    ? []
    : nestedInventions(parent).filter((leaf) => ids.has(leaf.node_id));

/** The nested inventions a node imports: the nested leaves upstream of it, in post-order, so a provider comes before the ones that import it. */
export const importProviders = (
  parent: InventionLedger,
  nodeId: string,
): NestedLeaf[] => nestedIn(parent, new Set(upstreamClosure(parent, nodeId)));

/** The providers with their import names, or why one invention cannot import them all. */
const namedProviders = (
  providers: readonly NestedLeaf[],
): Result<Named[], string> => {
  if (providers.length > MAX_IMPORTS)
    return err(
      `${providers.length} nested inventions would be imported, and one invention may import at most ${MAX_IMPORTS}`,
    );
  const named: Named[] = [];
  for (const leaf of providers) {
    const name = importNameOf(leaf.path);
    if (name === undefined)
      return err(
        `${leaf.path} gives no import name; name the folder with letters, digits and _`,
      );
    const twin = named.find((other) => other.name === name);
    if (twin !== undefined)
      return err(
        `${twin.leaf.path} and ${leaf.path} would both be the import ${name}; rename one of the two folders`,
      );
    named.push({ leaf, name });
  }
  return ok(named);
};

/**
 * Why a nested invention cannot import the nested leaves that `dependsOn` names, with the ones
 * upstream of them, as one sentence; undefined when it can. The reasons are a folder that gives
 * no import name, two folders that give one name, and more than {@link MAX_IMPORTS} imports.
 * For a new decision, whose `depends_on` the ledger does not hold yet.
 */
export const importPlanProblem = (
  parent: InventionLedger,
  dependsOn: readonly string[],
): string | undefined => {
  const ids = dependsOn.flatMap((id) => [id, ...upstreamClosure(parent, id)]);
  const named = namedProviders(nestedIn(parent, new Set(ids)));
  return named.ok ? undefined : named.error;
};

/** True for a built file that goes into an import: not a test, not a copy the provider imports itself, and not its root Makefile, whose place the marker takes. */
const isExported = (path: string): boolean =>
  !isTestFile(path) && !isImportPath(path) && path !== IMPORT_MARKER;

/**
 * The files a nested invention hands to the ones that import it: the build files of every passing
 * build, each path once (the older build wins), sorted by path. A build that a split with
 * integration `none` kept is left out, as the nested digest leaves it out.
 */
const exportedFiles = (ledger: InventionLedger): NestedFile[] => {
  const builds = Object.values(ledger.nodes).flatMap((node) =>
    node.build?.passed === true && !isUnintegratedSplit(node)
      ? [node.build]
      : [],
  );
  const seen = new Map<string, string>();
  for (const build of builds.sort((a, b) => a.build_id - b.build_id))
    for (const { path, sha256 } of build.files)
      if (isExported(path) && !seen.has(path)) seen.set(path, sha256);
  return [...seen]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, sha256]) => ({ path, sha256 }));
};

/** The import set of one provider, or why it cannot be imported now. */
const importSetOf = (
  { leaf, name }: Named,
  ledger: InventionLedger | undefined,
): Result<InventionImportSet, string> => {
  const { path } = leaf;
  if (ledger === undefined) return err(`${path} has no ledger yet`);
  const statuses = inventionStatuses(ledger);
  if (nestedDigest(ledger, statuses) === null)
    return err(`${path} is not complete: ${nestedProgress(ledger, statuses)}`);
  if (nestedInventions(ledger).length > 0)
    return err(
      `${path} holds nested inventions of its own, and only a part without them can be imported`,
    );
  const files = exportedFiles(ledger);
  return ok({ name, node_id: leaf.node_id, from: path, files });
};

/**
 * The imports of the nested invention `nodeId` of the parent: one set per nested leaf upstream of
 * it, in post-order, with the files of every passing build of that leaf's own ledger (no test
 * file, no path under `imports/`). `children` holds those ledgers by folder. A node with no nested
 * leaf upstream gives no set. The error is one sentence: too many imports, a folder that gives no
 * import name or the name of another, a ledger that is missing or not complete, or a provider that
 * holds nested inventions itself.
 */
export const importSetsFor = (
  parent: InventionLedger,
  nodeId: string,
  children: ReadonlyMap<string, InventionLedger>,
): Result<InventionImportSet[], string> => {
  const named = namedProviders(importProviders(parent, nodeId));
  if (!named.ok) return named;
  const sets: InventionImportSet[] = [];
  for (const provider of named.value) {
    const set = importSetOf(provider, children.get(provider.leaf.path));
    if (!set.ok) return set;
    sets.push(set.value);
  }
  return ok(sets);
};

/**
 * The digest an import leaf is pinned by: the sha256 of the sorted lines `file:<path>:<sha256>`,
 * joined by a newline. The order of the files changes nothing, and the digest of a set equals the
 * pin of its copies while they are as the parent wrote them.
 */
export const importDigest = (files: readonly NestedFile[]): string => {
  const lines = files.map((file) => `file:${file.path}:${file.sha256}`);
  const unique = [...new Set(lines)].sort();
  return createHash("sha256").update(unique.join("\n")).digest("hex");
};
