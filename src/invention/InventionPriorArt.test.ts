import { chmod, mkdir, stat, writeFile } from "node:fs/promises";
import { delimiter, join, sep } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { findPriorArt } from "./InventionPriorArt.js";

const json = (value: unknown, ok = true): Response =>
  ({ ok, json: async () => value }) as Response;

const workspaceOf = async (files: Record<string, string>) => {
  const dir = await createTestTempDirectory("rea-invention-");
  for (const [name, body] of Object.entries(files)) {
    await mkdir(join(dir, name, ".."), { recursive: true });
    await writeFile(join(dir, name), body);
  }
  return dir;
};

const find = async (
  dir: string,
  words: string[],
  registries: ("npm" | "pypi" | "crates" | "github")[] = [],
  deps: Parameters<typeof findPriorArt>[3] = {},
) => {
  const result = await findPriorArt(dir, { words, registries }, "op", {
    path: "",
    aptStatusPath: join(dir, "missing-dpkg-status"),
    ...deps,
  });
  if (!result.ok) throw result.error;
  return result.value;
};

describe("findPriorArt local", () => {
  it("matches declared packages by name or description and ranks by matched words", async () => {
    const dir = await workspaceOf({
      "package.json": JSON.stringify({
        dependencies: {
          "fast-json": "^1.0.0",
          lodash: "^4.0.0",
          orderbook: "2.0.0",
        },
        devDependencies: { zod: "^4" },
      }),
      "package-lock.json": JSON.stringify({
        packages: { "node_modules/lodash": { version: "4.17.21" } },
      }),
      "node_modules/zod/package.json": JSON.stringify({
        description: "json schema validation",
      }),
      "requirements.txt": "json-tricks==3.1\n",
      "Cargo.toml": '[dependencies]\nserde_json = "1.0"\n',
      "go.mod": "module x\nrequire github.com/tidwall/gjson v1.17.0\n",
    });
    const found = await find(dir, ["fast", "json"]);
    expect(
      found.map((f) => [
        f.source.kind === "package" ? f.source.name : "",
        f.why,
      ]),
    ).toEqual([
      ["fast-json", "declared in package.json"],
      ["github.com/tidwall/gjson", "declared in go.mod"],
      ["json-tricks", "declared in requirements.txt"],
      ["serde_json", "declared in Cargo.toml"],
      ["zod", "declared in package.json"],
    ]);
    expect(found[4]?.provides).toBe("json schema validation");
    expect(found[0]?.provides).toBe("fast-json");
    const lock = await find(dir, ["lodash"]);
    expect(lock[0]?.source).toMatchObject({ version: "4.17.21" });
    expect((await find(dir, ["gjson"]))[0]?.source).toMatchObject({
      ecosystem: "go",
      version: "v1.17.0",
    });
  });

  it("lists only executable files and leaves their versions unverified", async () => {
    const bin = await createTestTempDirectory("rea-bin-");
    const tool = join(bin, "jqlike.exe");
    const dir = await workspaceOf({});
    const marker = join(dir, "launched");
    await writeFile(tool, `#!/bin/sh\ntouch "${marker}"\nprintf '1.2.3\\n'\n`);
    await chmod(tool, 0o755);
    await mkdir(join(bin, "jqlike-dir.exe"));
    await writeFile(join(bin, "jqlike-doc"), "file contents");
    const found = await find(dir, ["jqlike"], [], { path: bin });
    expect(found).toEqual([
      {
        source: {
          kind: "tool",
          name: "jqlike.exe",
          version_command: [tool, "--version"],
          version: "unknown",
        },
        provides: "jqlike.exe",
        why: "executable on PATH; version unverified",
      },
    ]);
    await expect(stat(marker)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reads only installed packages from the local dpkg status file", async () => {
    const dir = await workspaceOf({
      status: [
        "Package: libfoo\nStatus: hold ok installed\nVersion: 1.2-3",
        "Package: libfoo-old\nStatus: deinstall ok config-files\nVersion: 1.1",
      ].join("\n\n"),
    });
    const aptStatusPath = join(dir, "status");
    expect(await find(dir, ["libfoo"], [], { aptStatusPath })).toEqual([
      {
        source: {
          kind: "package",
          ecosystem: "apt",
          name: "libfoo",
          version: "1.2-3",
        },
        provides: "libfoo",
        why: "installed apt package",
      },
    ]);
    expect(await find(dir, ["libfoo"])).toEqual([]);
  });

  it("returns nothing for no words, caps at 10, and refuses a missing workspace", async () => {
    const many = Object.fromEntries(
      Array.from({ length: 15 }, (_, i) => [`widget-${i}`, "1.0.0"]),
    );
    const dir = await workspaceOf({
      "package.json": JSON.stringify({ dependencies: many }),
    });
    expect(await find(dir, [])).toEqual([]);
    expect(await find(dir, ["widget"])).toHaveLength(10);
    const missing = await findPriorArt(
      join(dir, "nope"),
      { words: ["x"], registries: [] },
      "op",
    );
    expect(missing.ok).toBe(false);
  });
});

describe("findPriorArt sbin folders", () => {
  it("keeps executables from bin and excludes sbin", async () => {
    const root = await createTestTempDirectory("rea-path-");
    const programs = [
      ["bin", "haltlike.exe"],
      ["sbin", "haltlike.exe"],
      ["sbin", "haltlike-admin.exe"],
    ] as const;
    for (const [folder, name] of programs) {
      await mkdir(join(root, folder), { recursive: true });
      await writeFile(join(root, folder, name), "#!/bin/sh\n");
      await chmod(join(root, folder, name), 0o755);
    }
    const dir = await workspaceOf({});
    const path = [join(root, "sbin"), join(root, "bin")].join(delimiter);
    const found = await find(dir, ["halt"], [], { path });
    expect(found).toEqual([
      {
        source: {
          kind: "tool",
          name: "haltlike.exe",
          version_command: [join(root, "bin", "haltlike.exe"), "--version"],
          version: "unknown",
        },
        provides: "haltlike.exe",
        why: "executable on PATH; version unverified",
      },
    ]);
    // A trailing separator does not hide the folder's name.
    const trailing = `${join(root, "sbin")}${sep}`;
    const none = await find(dir, ["halt"], [], { path: trailing });
    expect(none).toEqual([]);
  });
});

describe("findPriorArt remote", () => {
  const sha = "a".repeat(40);
  const fetchOf = (routes: Record<string, unknown>) =>
    vi.fn(async (url: string, init?: RequestInit) => {
      const hit = Object.keys(routes).find((prefix) => url.startsWith(prefix));
      if (hit === undefined) throw new Error(`unexpected ${url}`);
      expect(new Headers(init?.headers).get("User-Agent")).toBe(
        "rea-invention",
      );
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return json(routes[hit]);
    });

  it("uses the default transport only for a configured registry", async () => {
    const dir = await workspaceOf({});
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        json({ info: { name: "requests", version: "2.32.0" } }),
      );
    try {
      expect(await find(dir, ["requests"])).toEqual([]);
      expect(fetcher).not.toHaveBeenCalled();
      expect(await find(dir, ["requests"], ["pypi"])).toMatchObject([
        { source: { kind: "package", ecosystem: "pypi", name: "requests" } },
      ]);
      expect(fetcher).toHaveBeenCalledWith(
        "https://pypi.org/pypi/requests/json",
        expect.anything(),
      );
    } finally {
      fetcher.mockRestore();
    }
  });

  it("searches only the listed registries and sends only the words", async () => {
    const dir = await workspaceOf({});
    const fetcher = fetchOf({
      "https://registry.npmjs.org/-/v1/search?text=order%20book&size=5": {
        objects: [
          {
            package: {
              name: "orderbook-js",
              version: "3.0.0",
              description: "an order book",
            },
          },
          { package: {} },
        ],
      },
      "https://crates.io/api/v1/crates?q=order%20book&per_page=5": {
        crates: [
          {
            name: "orderbook",
            max_stable_version: "0.4.0",
            description: "book",
          },
        ],
      },
    });
    const found = await find(dir, ["order", "book"], ["npm", "crates"], {
      fetch: fetcher,
    });
    expect(found.map((f) => f.source)).toEqual([
      {
        kind: "package",
        ecosystem: "crates",
        name: "orderbook",
        version: "0.4.0",
      },
      {
        kind: "package",
        ecosystem: "npm",
        name: "orderbook-js",
        version: "3.0.0",
      },
    ]);
    expect(found[1]?.why).toBe("found on npm");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("looks PyPI up by word", async () => {
    const dir = await workspaceOf({});
    const fetcher = fetchOf({
      "https://pypi.org/pypi/requests/json": {
        info: { name: "requests", version: "2.32.0", summary: "HTTP" },
      },
    });
    const found = await find(dir, ["requests"], ["pypi"], { fetch: fetcher });
    expect(found[0]).toMatchObject({
      source: {
        kind: "package",
        ecosystem: "pypi",
        name: "requests",
        version: "2.32.0",
      },
      provides: "HTTP",
    });
  });

  it("gives GitHub hits only with a resolvable head commit", async () => {
    const dir = await workspaceOf({});
    const fetcher = vi.fn(async (url: string) => {
      if (
        url.startsWith("https://api.github.com/search/repositories?q=matching")
      )
        return json({
          items: [
            {
              full_name: "a/good",
              clone_url: "https://github.com/a/good.git",
              default_branch: "main",
              description: "matching",
            },
            {
              full_name: "a/bad",
              clone_url: "https://github.com/a/bad.git",
              default_branch: "main",
            },
          ],
        });
      if (url === "https://api.github.com/repos/a/good/commits/main")
        return json({ sha });
      return json({}, false);
    });
    const found = await find(dir, ["matching"], ["github"], { fetch: fetcher });
    expect(found).toEqual([
      {
        source: { kind: "git", url: "https://github.com/a/good.git", rev: sha },
        provides: "matching",
        why: "found on GitHub",
      },
    ]);
  });

  it("treats failures, timeouts and bad bodies as no hits", async () => {
    const dir = await workspaceOf({});
    const thrown = vi.fn(async () => {
      throw new Error("offline");
    });
    expect(
      await find(dir, ["x1"], ["npm", "crates", "github", "pypi"], {
        fetch: thrown,
      }),
    ).toEqual([]);
    const bad = vi.fn(async () => json("nonsense"));
    expect(
      await find(dir, ["x1"], ["npm", "crates", "github", "pypi"], {
        fetch: bad,
      }),
    ).toEqual([]);
    const refused = vi.fn(async () => json({}, false));
    expect(await find(dir, ["x1"], ["npm"], { fetch: refused })).toEqual([]);
  });
});
