import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { z } from "zod";

const docs = new URL("../../docs/guides/invention/", import.meta.url);
const skill = new URL("../../skills/invent-anything/", import.meta.url);
const page = {
  limit: z.int().min(1).max(50).optional(),
  cursor: z.string().max(128).optional(),
};
const searchSchema = z.strictObject({
  query: z.string().trim().min(1).max(256),
  ...page,
});
const sectionSchema = z.strictObject({ locator: z.string().max(240), ...page });

// Only package-owned Markdown is eligible. Locators are opaque IDs, never file paths.
async function index(signal: AbortSignal) {
  const guides = (await readdir(docs, { withFileTypes: true }))
    .filter((f) => f.isFile() && /^[a-z0-9-]+\.md$/i.test(f.name))
    .map((f) => f.name)
    .sort();
  const sources: [string, URL][] = [
    ["skill", new URL("SKILL.md", skill)],
    ["ledger", new URL("references/ledger-workflow.md", skill)],
    ...guides.map((name): [string, URL] => [
      name.slice(0, -3),
      new URL(name, docs),
    ]),
  ];
  const sections: {
    locator: string;
    title: string;
    document: string;
    body: string;
  }[] = [];
  const revision = createHash("sha256");
  for (const [document, url] of sources) {
    const content = await readFile(url, { encoding: "utf8", signal });
    revision.update(document).update(content);
    const version = createHash("sha256")
      .update(content)
      .digest("hex")
      .slice(0, 12);
    let fence = "",
      current: (typeof sections)[number] | undefined,
      ordinal = 0;
    for (const line of content.split(/\r?\n/)) {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker.startsWith(fence) && line.trim() === marker) fence = "";
      }
      const heading = !fence && line.match(/^#{1,6}\s+(.+)/);
      if (heading) {
        current = {
          document,
          title: heading[1]!,
          locator: document + "#" + ++ordinal + "-" + version,
          body: "",
        };
        sections.push(current);
      }
      if (current) current.body += line + "\n";
    }
  }
  return { sections, revision: revision.digest("hex") };
}

function offsetFor(key: string, cursor?: string) {
  const prefix =
    createHash("sha256").update(key).digest("hex").slice(0, 20) + "-";
  if (
    cursor !== undefined &&
    (!cursor.startsWith(prefix) ||
      !/^\d{1,9}$/.test(cursor.slice(prefix.length)))
  )
    throw new Error(
      "Stale or unrelated guidance cursor. Repeat the initial request.",
    );
  return {
    offset: cursor ? Number(cursor.slice(prefix.length)) : 0,
    token: (n: number) => prefix + n,
  };
}

async function search(input: unknown, signal: AbortSignal) {
  const { query, limit = 8, cursor } = searchSchema.parse(input);
  const { sections, revision } = await index(signal);
  const { offset, token } = offsetFor(revision + "search:" + query, cursor);
  const terms = [...new Set(query.toLowerCase().split(/\s+/))];
  const hits = sections
    .flatMap(({ body, ...item }) => {
      const title = item.title.toLowerCase(),
        value = body.toLowerCase();
      if (!terms.every((term) => value.includes(term))) return [];
      const first = value.indexOf(terms[0]!);
      return [
        {
          ...item,
          score: terms.filter((term) => title.includes(term)).length,
          excerpt: body.slice(Math.max(0, first - 64), first + 170).trim(),
        },
      ];
    })
    .sort((a, b) => b.score - a.score || a.locator.localeCompare(b.locator));
  return {
    revision,
    total: hits.length,
    sections: hits.slice(offset, offset + limit),
    ...(offset + limit < hits.length
      ? { next_cursor: token(offset + limit) }
      : {}),
  };
}

async function read(input: unknown, signal: AbortSignal) {
  const { locator, limit = 8, cursor } = sectionSchema.parse(input);
  const { sections, revision } = await index(signal);
  const section = sections.find((item) => item.locator === locator);
  if (!section)
    throw new Error(
      "Unknown section. Use a locator returned by search_guidance.",
    );
  const { offset, token } = offsetFor(revision + "read:" + locator, cursor);
  const chars = Array.from(section.body);
  const end = offset + limit * 1024;
  return {
    locator,
    revision,
    title: section.title,
    document: section.document,
    text: chars.slice(offset, end).join(""),
    ...(end < chars.length ? { next_cursor: token(end) } : {}),
  };
}

export const guidanceOperations = {
  search_guidance: {
    name: "search_guidance",
    description:
      "Search installed IA documentation and skills for all query terms. Return ranked excerpts, locators and a continuation cursor.",
    inputSchema: searchSchema,
    readOnly: true,
    run: search,
  },
  read_guidance_section: {
    name: "read_guidance_section",
    description:
      "Read an installed IA section by search locator. Limit counts 1024-character blocks. Pass the returned cursor to continue.",
    inputSchema: sectionSchema,
    readOnly: true,
    run: read,
  },
} as const;
