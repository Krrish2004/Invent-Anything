import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import bencode from "bencode";
import { afterEach, expect, it, vi } from "vitest";
import { torrentFind, torrentDownload } from "../../src/invention/Torrents.js";
import { createTestTempDirectory } from "../fixtures/temporaryDirectory.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

function fixture(first = "a b.js") {
  const hash = (s: string) => createHash("sha1").update(s).digest();
  return new Response(
    Buffer.from(
      bencode.encode({
        info: {
          name: "example",
          "piece length": 4,
          pieces: Buffer.concat([hash("ab\0c"), hash("de")]),
          files: [
            { length: 2, path: ["lib", first] },
            { length: 1, path: ["pad"], attr: "p" },
            { length: 3, path: ["b.js"] },
          ],
        },
      }),
    ),
  );
}
const software = () =>
  vi.fn().mockResolvedValueOnce(Response.json({ result: "software" }));
const request = async () => ({
  workspace: await createTestTempDirectory("ia-transfer-"),
  identifier: "example",
  apply: true,
});

it("returns bounded software search candidates and their torrent locations", async () => {
  const fetcher = vi.fn().mockResolvedValue(
    Response.json({
      response: {
        numFound: 2,
        docs: [
          { identifier: "example", title: "Sample" },
          { identifier: "other" },
        ],
      },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  const result = await torrentFind({ query: "some source", limit: 1 });
  expect(result.total).toBe(2);
  expect(result.results).toEqual([
    {
      identifier: "example",
      title: "Sample",
      source_url: "https://archive.org/details/example",
      torrent_url:
        "https://archive.org/download/example/example_archive.torrent",
    },
  ]);
  expect(fetcher.mock.calls[0]?.[0].searchParams.get("q")).toContain(
    'mediatype:software AND format:"Archive BitTorrent"',
  );
});

it("verifies pieces across file boundaries and padding before returning local files", async () => {
  const input = await request();
  const fetcher = software()
    .mockResolvedValueOnce(fixture())
    .mockResolvedValueOnce(new Response("ab"))
    .mockResolvedValueOnce(new Response("cde"));
  vi.stubGlobal("fetch", fetcher);
  const result = await torrentDownload(input);
  if (!("directory" in result)) throw new Error("Missing output directory");
  expect(result.verified_bytes).toBe(6);
  expect(result.files).toHaveLength(2);
  expect(result.files?.[0]?.sha256).toBe(
    createHash("sha256").update("ab").digest("hex"),
  );
  expect(await readFile(join(result.directory, "lib", "a b.js"), "utf8")).toBe(
    "ab",
  );
  expect(fetcher.mock.calls[2]?.[0].href).toBe(
    "https://archive.org/download/example/lib/a%20b.js",
  );
});

it.each(["..", "/tmp", "a\\b", "file:stream", "CON", ""])(
  "rejects unsafe path component %j before downloading",
  async (name) => {
    const input = await request();
    const fetcher = software().mockResolvedValueOnce(fixture(name));
    vi.stubGlobal("fetch", fetcher);
    await expect(torrentDownload(input)).rejects.toThrow(
      "Invalid torrent path component",
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await readdir(input.workspace)).toEqual([]);
  },
);
it("rejects oversized metadata claims before file transfer", async () => {
  const input = await request();
  vi.stubGlobal("fetch", software().mockResolvedValueOnce(fixture()));
  await expect(torrentDownload({ ...input, max_bytes: 5 })).rejects.toThrow(
    "max_bytes",
  );
  expect(await readdir(input.workspace)).toEqual([]);
});
it.each(["cd", "cdef", "cdX"])(
  "cleans up when the final payload is invalid (%s)",
  async (body) => {
    const input = await request();
    vi.stubGlobal(
      "fetch",
      software()
        .mockResolvedValueOnce(fixture())
        .mockResolvedValueOnce(new Response("ab"))
        .mockResolvedValueOnce(new Response(body)),
    );
    await expect(torrentDownload(input)).rejects.toThrow(
      /Incomplete|exceeds byte limit|failed verification/,
    );
    expect(await readdir(input.workspace)).toEqual([]);
  },
);
it("rejects external redirects before following them", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.redirect("https://example.org/"));
  vi.stubGlobal("fetch", fetcher);
  await expect(torrentDownload(await request())).rejects.toThrow(
    "Unexpected archive redirect",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("cancels an in-flight transfer and removes partial files", async () => {
  const input = await request();
  const controller = new AbortController();
  vi.stubGlobal(
    "fetch",
    software()
      .mockResolvedValueOnce(fixture())
      .mockImplementationOnce(() => {
        controller.abort();
        return new Response("ab");
      }),
  );
  await expect(torrentDownload(input, controller.signal)).rejects.toThrow();
  expect(await readdir(input.workspace)).toEqual([]);
});
it("inspects only metadata and refuses a changed info hash", async () => {
  const input = await request();
  const fetcher = software().mockResolvedValueOnce(fixture());
  vi.stubGlobal("fetch", fetcher);
  const preview = await torrentDownload({
    ...input,
    apply: false,
    inspect: true,
  });
  if (!("entries" in preview)) throw new Error("Missing torrent inspection");
  expect(preview.entries).toHaveLength(3);
  expect(preview.info_hash).toHaveLength(40);
  expect(fetcher).toHaveBeenCalledTimes(2);
  vi.stubGlobal("fetch", software().mockResolvedValueOnce(fixture("other")));
  await expect(
    torrentDownload({ ...input, expected_info_hash: preview.info_hash }),
  ).rejects.toThrow("hash changed");
  expect(await readdir(input.workspace)).toEqual([]);
});
it("rejects non-software items before requesting their torrent", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ result: "audio" }));
  vi.stubGlobal("fetch", fetcher);
  await expect(torrentDownload(await request())).rejects.toThrow(
    "software item",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it.each(["l-3:abcde", "d4:infod", "d4:infoi01ee", "l".repeat(100)])(
  "bounds malformed metadata %s",
  async (data) => {
    vi.stubGlobal(
      "fetch",
      software().mockResolvedValueOnce(new Response(data)),
    );
    await expect(torrentDownload(await request())).rejects.toThrow(
      "torrent metadata",
    );
  },
);
