import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { readTorrentInfo } from "./TorrentMetadata.js";
import { z } from "zod";

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/);
export const torrentFindSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^"\\\p{Cc}]+$/u),
  limit: z.int().min(1).max(50).optional(),
});
export const torrentDownloadSchema = z.strictObject({
  identifier,
  workspace: z
    .string()
    .refine(isAbsolute, "Provide an absolute workspace path."),
  apply: z.boolean().optional(),
  inspect: z.boolean().optional(),
  expected_info_hash: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .optional(),
  max_bytes: z.int().positive().optional(),
  timeout_seconds: z.int().min(1).max(3600).optional(),
});
const root = "https://archive.org/";
const seed = root + "download/";
const links = (id: string) => ({
  source_url: root + "details/" + id,
  torrent_url: seed + id + "/" + id + "_archive.torrent",
});
const deadline = (ms: number, signal?: AbortSignal) =>
  AbortSignal.any([AbortSignal.timeout(ms), ...(signal ? [signal] : [])]);

// Follow archive storage redirects only. Never contact trackers or hosts supplied by metadata.
async function* chunks(address: string, limit: number, signal: AbortSignal) {
  let url = new URL(address);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.username ||
      url.password ||
      !(url.hostname === "archive.org" || url.hostname.endsWith(".archive.org"))
    )
      throw new Error("Unexpected archive redirect.");
    const response = await fetch(url, { signal, redirect: "manual" });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw new Error(
        "Archive request failed for " +
          address +
          " (HTTP " +
          response.status +
          ").",
      );
    }
    const reader = response.body.getReader();
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        size += value.length;
        if (size > limit)
          throw new Error("Archive response exceeds byte limit.");
        yield value;
      }
    } finally {
      await reader.cancel();
    }
  }
  throw new Error("Too many archive redirects.");
}

async function metadata(url: string, signal: AbortSignal) {
  const parts: Uint8Array[] = [];
  for await (const part of chunks(url, 2 * 1024 * 1024, signal))
    parts.push(part);
  return Buffer.concat(parts);
}
const searchResult = z.object({
  response: z.object({
    numFound: z.int().nonnegative(),
    docs: z
      .array(
        z.object({
          identifier,
          title: z.string().optional(),
          item_size: z.int().nonnegative().optional(),
          licenseurl: z.string().optional(),
        }),
      )
      .max(50),
  }),
});

export async function torrentFind(
  input: z.input<typeof torrentFindSchema>,
  signal?: AbortSignal,
) {
  const { query, limit = 10 } = torrentFindSchema.parse(input);
  const params = new URLSearchParams({
    q:
      'mediatype:software AND format:"Archive BitTorrent" AND ("' +
      query +
      '")',
    "fl[]": "identifier,title,item_size,licenseurl",
    rows: String(limit),
    output: "json",
  });
  const bytes = await metadata(
    root + "advancedsearch.php?" + params,
    deadline(30000, signal),
  );
  const { response } = searchResult.parse(JSON.parse(bytes.toString("utf8")));
  return {
    query,
    total: response.numFound,
    results: response.docs.slice(0, limit).map((item) => ({
      ...item,
      ...links(item.identifier),
    })),
  };
}

const text = z
  .instanceof(Uint8Array)
  .transform((value) =>
    new TextDecoder("utf-8", { fatal: true }).decode(value),
  );
const component = text.refine(
  (name) =>
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !/[\\/:\p{Cc}]/u.test(name) &&
    !/[. ]$/.test(name) &&
    !/^(con|aux|prn|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name),
  "Invalid torrent path component",
);
const infoSchema = z.object({
  name: text,
  "piece length": z.int().positive(),
  pieces: z.instanceof(Uint8Array),
  files: z
    .array(
      z.object({
        length: z.int().nonnegative(),
        path: z.array(component).min(1).max(64),
        attr: text.optional(),
      }),
    )
    .min(1)
    .max(4096),
});

function manifest(bytes: Buffer, id: string, limit: number) {
  const { decoded, raw } = readTorrentInfo(bytes);
  const { info } = z
    .object({ info: z.record(z.string(), z.unknown()) })
    .parse(decoded);
  const data = infoSchema.parse(info);
  if (data.name !== id) throw new Error("Archive torrent identity mismatch.");
  const total = data.files.reduce((sum, file) => sum + file.length, 0);
  if (total > limit)
    throw new Error(
      "Torrent requires " + total + " bytes, exceeding max_bytes.",
    );
  if (
    !total ||
    data.pieces.length !== 20 * Math.ceil(total / data["piece length"])
  )
    throw new Error("Invalid torrent piece count.");
  return {
    data,
    total,
    info_hash: createHash("sha1").update(raw).digest("hex"),
  };
}

// A BitTorrent piece may span file boundaries, including BEP 47 zero padding.
function verifier(data: z.output<typeof infoSchema>, total: number) {
  let offset = 0,
    index = 0,
    hash = createHash("sha1");
  return (chunk: Uint8Array) => {
    for (let start = 0; start < chunk.length;) {
      const count = Math.min(
        chunk.length - start,
        data["piece length"] - (offset % data["piece length"]),
      );
      hash.update(chunk.subarray(start, start + count));
      offset += count;
      start += count;
      if (offset === total || offset % data["piece length"] === 0) {
        if (
          !hash
            .digest()
            .equals(data.pieces.subarray(index * 20, index * 20 + 20))
        )
          throw new Error(
            "Torrent piece " +
              index +
              " failed verification. Check for an updated torrent.",
          );
        index++;
        hash = createHash("sha1");
      }
    }
  };
}

async function* padding(length: number, signal: AbortSignal) {
  const zeros = Buffer.alloc(Math.min(length, 65536));
  while (length > 0) {
    signal.throwIfAborted();
    yield zeros.subarray(0, length);
    length -= zeros.length;
  }
}

async function checkSoftware(id: string, signal: AbortSignal) {
  const category = await metadata(
    root + "metadata/" + id + "/metadata/mediatype",
    signal,
  );
  if (
    !z
      .object({ result: z.literal("software") })
      .safeParse(JSON.parse(category.toString("utf8"))).success
  )
    throw new Error("Expected an Internet Archive software item.");
}

export async function torrentDownload(
  input: z.input<typeof torrentDownloadSchema>,
  parent?: AbortSignal,
) {
  const {
    identifier: id,
    workspace,
    apply = false,
    inspect = false,
    expected_info_hash,
    max_bytes = 256 * 1024 * 1024,
    timeout_seconds = 120,
  } = torrentDownloadSchema.parse(input);
  const plan = {
    identifier: id,
    ...links(id),
    workspace,
    max_bytes,
    timeout_seconds,
    transport: "https-web-seed",
  };
  if (apply && inspect) throw new Error("Choose inspect or apply, not both.");
  if (!apply && !inspect) return { ...plan, preview: true };
  const signal = deadline(timeout_seconds * 1000, parent);
  const base = await realpath(workspace);
  if (!(await stat(base)).isDirectory())
    throw new Error("Expected a workspace directory.");
  await checkSoftware(id, signal);
  const { data, total, info_hash } = manifest(
    await metadata(plan.torrent_url, signal),
    id,
    max_bytes,
  );
  if (expected_info_hash && expected_info_hash !== info_hash)
    throw new Error("Torrent info hash changed. Inspect the updated metadata.");
  if (inspect)
    return {
      ...plan,
      preview: true,
      info_hash,
      total_bytes: total,
      entries: data.files.map((file) => ({
        name: file.path.join("/"),
        bytes: file.length,
        padding: file.attr?.includes("p") ?? false,
      })),
    };
  const check = verifier(data, total);
  const directory = await mkdtemp(join(base, "ia-reference-"));
  try {
    const files = [];
    for (const file of data.files) {
      signal.throwIfAborted();
      if (file.attr?.includes("p")) {
        for await (const part of padding(file.length, signal)) check(part);
        continue;
      }
      const path = join(directory, ...file.path);
      await mkdir(dirname(path), { recursive: true });
      const url = seed + id + "/" + file.path.map(encodeURIComponent).join("/");
      const digest = createHash("sha256");
      let size = 0;
      async function* verified() {
        if (file.length > 0)
          for await (const part of chunks(url, file.length, signal)) {
            check(part);
            digest.update(part);
            size += part.length;
            yield part;
          }
        if (size !== file.length)
          throw new Error("Incomplete archive file: " + url);
      }
      await pipeline(
        verified(),
        createWriteStream(path, { flags: "wx", mode: 0o600 }),
        { signal },
      );
      files.push({ path, url, bytes: size, sha256: digest.digest("hex") });
    }
    signal.throwIfAborted();
    if (!files.length) throw new Error("Torrent contains only padding.");
    return {
      ...plan,
      preview: false,
      directory,
      info_hash,
      verified_bytes: total,
      files,
    };
  } catch (cause) {
    await rm(directory, { recursive: true, force: true });
    throw cause;
  }
}
