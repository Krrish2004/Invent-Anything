import type { InventionExistingSource } from "../domain/invention/inventionExistingSource.js";
import type { PriorArtCandidate } from "./InventionPriorArtLocal.js";

/** The registries IA may search. */
export type RemoteRegistry = "npm" | "pypi" | "crates" | "github";

export type FetchFunction = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

const TIMEOUT_MS = 10_000;
const HITS = 5;

type Json = Readonly<Record<string, unknown>>;

const asJson = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};

const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.map(asJson) : [];

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** GET a JSON document with a generic User-Agent; any failure is null, never a throw. */
const getJson = async (
  fetcher: FetchFunction,
  url: string,
): Promise<Json | null> => {
  try {
    const response = await fetcher(url, {
      headers: { "User-Agent": "rea-invention", Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? asJson(await response.json()) : null;
  } catch {
    return null;
  }
};

interface PackageFields {
  readonly registry: string;
  readonly ecosystem: "npm" | "pypi" | "crates";
  readonly name: string | undefined;
  readonly version: string | undefined;
  readonly description: string | undefined;
}

const packageHit = ({
  registry,
  ecosystem,
  name,
  version,
  description,
}: PackageFields): PriorArtCandidate[] =>
  name === undefined || version === undefined
    ? []
    : [
        {
          name,
          ...(description === undefined ? {} : { description }),
          why: `found on ${registry}`,
          local: false,
          source: (): InventionExistingSource => ({
            kind: "package",
            ecosystem,
            name,
            version,
          }),
        },
      ];

const npmSearch = async (fetcher: FetchFunction, query: string) => {
  const url = `https://registry.npmjs.org/-/v1/search?text=${query}&size=${HITS}`;
  const found = await getJson(fetcher, url);
  return list(found?.objects).flatMap((item) => {
    const pkg = asJson(item.package);
    return packageHit({
      registry: "npm",
      ecosystem: "npm",
      name: text(pkg.name),
      version: text(pkg.version),
      description: text(pkg.description),
    });
  });
};

const cratesSearch = async (fetcher: FetchFunction, query: string) => {
  const url = `https://crates.io/api/v1/crates?q=${query}&per_page=${HITS}`;
  const found = await getJson(fetcher, url);
  return list(found?.crates).flatMap((item) =>
    packageHit({
      registry: "crates.io",
      ecosystem: "crates",
      name: text(item.name),
      version:
        text(item.max_stable_version) ??
        text(item.newest_version) ??
        text(item.max_version),
      description: text(item.description),
    }),
  );
};

const pypiLookup = async (fetcher: FetchFunction, words: readonly string[]) => {
  const names = words.filter((w) => /^[a-z0-9][a-z0-9._-]*$/u.test(w));
  const hits = await Promise.all(
    names.map((word) =>
      getJson(
        fetcher,
        `https://pypi.org/pypi/${encodeURIComponent(word)}/json`,
      ),
    ),
  );
  return hits.flatMap((found) => {
    const info = asJson(found?.info);
    return packageHit({
      registry: "PyPI",
      ecosystem: "pypi",
      name: text(info.name),
      version: text(info.version),
      description: text(info.summary),
    });
  });
};

const githubHead = async (
  fetcher: FetchFunction,
  fullName: string,
  branch: string,
): Promise<string | undefined> => {
  const repo = fullName.split("/").map(encodeURIComponent).join("/");
  const found = await getJson(
    fetcher,
    `https://api.github.com/repos/${repo}/commits/${encodeURIComponent(branch)}`,
  );
  const sha = text(found?.sha);
  return sha !== undefined && /^[0-9a-f]{40}$/u.test(sha) ? sha : undefined;
};

const githubSearch = async (fetcher: FetchFunction, query: string) => {
  const url = `https://api.github.com/search/repositories?q=${query}&per_page=${HITS}`;
  const found = await getJson(fetcher, url);
  const hits = await Promise.all(
    list(found?.items).map(async (item): Promise<PriorArtCandidate[]> => {
      const fullName = text(item.full_name);
      const cloneUrl = text(item.clone_url);
      const branch = text(item.default_branch);
      if (
        fullName === undefined ||
        cloneUrl === undefined ||
        branch === undefined
      )
        return [];
      // Search gives no commit, so a hit without a resolvable head is skipped.
      const rev = await githubHead(fetcher, fullName, branch);
      if (rev === undefined) return [];
      const description = text(item.description);
      return [
        {
          name: fullName,
          ...(description === undefined ? {} : { description }),
          why: "found on GitHub",
          local: false,
          source: (): InventionExistingSource => ({
            kind: "git",
            url: cloneUrl,
            rev,
          }),
        },
      ];
    }),
  );
  return hits.flat();
};

/** Search the listed registries for the words; a registry that fails yields no hits. */
export const remoteCandidates = async (
  words: readonly string[],
  registries: readonly RemoteRegistry[],
  fetcher: FetchFunction,
): Promise<PriorArtCandidate[]> => {
  const query = encodeURIComponent(words.join(" "));
  const wanted = new Set(registries);
  const searches: Promise<PriorArtCandidate[]>[] = [];
  if (wanted.has("npm")) searches.push(npmSearch(fetcher, query));
  if (wanted.has("crates")) searches.push(cratesSearch(fetcher, query));
  if (wanted.has("github")) searches.push(githubSearch(fetcher, query));
  if (wanted.has("pypi")) searches.push(pypiLookup(fetcher, words));
  return (await Promise.all(searches)).flat();
};
