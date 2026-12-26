import type { InventionKnowledge } from "./inventionLedger.js";

/** One source file as the draft reads it. */
export type DraftSourceFile = {
  readonly path: string;
  readonly doc: string | null;
  readonly exports: readonly { signature: string; doc: string | null }[];
  readonly imports: readonly string[];
};

/** An upstream node and the path of one of its files. */
export type DraftUpstream = {
  readonly node_id: string;
  readonly title: string;
  readonly path: string;
};

/** A knowledge draft plus the questions the source leaves open. */
export type SourceDraft = Required<InventionKnowledge> & {
  readonly gaps: string[];
};

const TEXT_LIMIT = 4000;
const GAP_LIMIT = 2000;
const SOURCE_LIMIT = 32;

const cap = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;

const firstSentence = (doc: string): string =>
  doc.split(/(?<=[.!?])\s/u)[0] ?? doc;

const EXTENSION = /\.(?:[cm]?[jt]sx?|py|go|rs)$/u;

/** A path or import specifier reduced to comparable segments. */
const stem = (item: string): string => {
  const bare = item.replace(EXTENSION, "").replace(/^(?:\.{1,2}\/)+/u, "");
  const dotted = /^\.+[\w.]+$/u.test(bare)
    ? bare.replace(/^\.+/u, "").replaceAll(".", "/")
    : bare;
  return dotted.replace(/^\/+|\/+$/gu, "");
};

const endsAt = (whole: string, part: string): boolean =>
  part !== "" && (whole === part || whole.endsWith(`/${part}`));

const owns = (upstream: DraftUpstream, specifier: string): boolean => {
  const spec = stem(specifier);
  const path = stem(upstream.path);
  const directory = path.includes("/")
    ? path.slice(0, path.lastIndexOf("/"))
    : "";
  return (
    endsAt(path, spec) || endsAt(directory, spec) || endsAt(spec, directory)
  );
};

const builtOn = (
  files: readonly DraftSourceFile[],
  upstream: readonly DraftUpstream[],
): string => {
  const imports = files.flatMap((file) => file.imports);
  if (imports.length === 0) return "No internal imports.";
  const owners = upstream.filter((node) =>
    imports.some((specifier) => owns(node, specifier)),
  );
  if (owners.length === 0) return "Imports no upstream node's files.";
  const names = owners.map((node) => `${node.node_id} ${node.title}`);
  return `Built on ${names.join(", ")}.`;
};

/** Draft a node's knowledge from its source files; absent answers become gaps. */
export const draftKnowledgeFromSource = (
  files: readonly DraftSourceFile[],
  title: string,
  upstream: readonly DraftUpstream[],
): SourceDraft => {
  const gaps: string[] = [];
  const docText = files.find((file) => file.doc !== null)?.doc ?? null;
  if (docText === null) gaps.push("what it is");
  const paths = files.map((file) => file.path).join(", ");
  const whatItIs =
    docText === null
      ? `${title}: ${files.length} source ${files.length === 1 ? "file" : "files"} (${paths}).`
      : firstSentence(docText);
  const exported = files.flatMap((file) => file.exports);
  if (exported.length === 0) gaps.push("what it does");
  const lines = exported.map(({ signature, doc }) =>
    doc === null
      ? `\`${signature}\``
      : `\`${signature}\` — ${firstSentence(doc)}`,
  );
  gaps.push(
    ...exported
      .filter(({ doc }) => doc === null)
      .map(({ signature }) => `undocumented export: ${signature}`),
  );
  return {
    what_it_is: cap(whatItIs, TEXT_LIMIT),
    what_it_does: cap(
      lines.length > 0
        ? lines.join("\n")
        : "No exports found in the source files.",
      TEXT_LIMIT,
    ),
    how_it_works: cap(builtOn(files, upstream), TEXT_LIMIT),
    sources: files.slice(0, SOURCE_LIMIT).map(({ path }) => ({
      basis: "observed" as const,
      reference: cap(path, 2000),
    })),
    gaps: gaps.map((gap) => cap(gap, GAP_LIMIT)),
  };
};
