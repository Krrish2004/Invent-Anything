import type {
  InventionNoPin,
  InventionPin,
} from "../domain/invention/inventionExisting.js";
import { readIfPresent, sha256 } from "./InventionPinSupport.js";

type Found = InventionPin | InventionNoPin;
type Lookup = (
  workspace: string,
  name: string,
  version: string,
) => Promise<Found>;

const absent = (file: string): Found => ({
  detail: `${file} not found in the workspace`,
});

const blocks = (text: string): string[] =>
  text.split(/^\[\[package\]\]\s*$/mu).slice(1);

const field = (block: string, key: string): string | undefined =>
  new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "mu").exec(block)?.[1];

const normalize = (name: string): string =>
  name.toLowerCase().replace(/[-_.]+/gu, "-");

/** npm: `packages["node_modules/<name>"]` of package-lock.json (lockfileVersion 2 or 3). */
export const npmPin: Lookup = async (workspace, name, version) => {
  const text = await readIfPresent(workspace, "package-lock.json");
  if (text === null) return absent("package-lock.json");
  let lock: unknown;
  try {
    lock = JSON.parse(text);
  } catch {
    return { detail: "package-lock.json is not valid JSON" };
  }
  const packages = (lock as { packages?: Record<string, unknown> }).packages;
  if (typeof packages !== "object" || packages === null)
    return {
      detail:
        "package-lock.json has no packages (needs lockfileVersion 2 or 3)",
    };
  const entry = Object.hasOwn(packages, `node_modules/${name}`)
    ? (packages[`node_modules/${name}`] as {
        version?: string;
        integrity?: string;
        resolved?: string;
      })
    : undefined;
  if (entry === undefined)
    return { detail: `package-lock.json does not list ${name}` };
  if (entry.version !== version)
    return {
      detail: `package-lock.json pins ${name}@${String(entry.version)}, not ${version}`,
    };
  const origin = entry.integrity ?? entry.resolved ?? "";
  return {
    digest: sha256(`${name}@${version}:${origin}`),
    detail: `package-lock.json pins ${name}@${version}`,
  };
};

const poetryPin = (
  text: string,
  name: string,
  version: string,
): Found | null => {
  const wanted = normalize(name);
  const mismatch: string[] = [];
  for (const block of blocks(text)) {
    const found = field(block, "name");
    if (found === undefined || normalize(found) !== wanted) continue;
    const have = field(block, "version");
    if (have !== version) {
      mismatch.push(String(have));
      continue;
    }
    const hashes = [...block.matchAll(/hash\s*=\s*"([^"]+)"/gu)].map(
      (m) => m[1],
    );
    return {
      digest: sha256(`${wanted}@${version}:${hashes.join(",")}`),
      detail: `poetry.lock pins ${found}@${version}`,
    };
  }
  return mismatch.length === 0
    ? null
    : {
        detail: `poetry.lock pins ${name}@${mismatch.join(", ")}, not ${version}`,
      };
};

const requirementsPin = (
  text: string,
  name: string,
  version: string,
): Found | null => {
  const wanted = normalize(name);
  const pattern =
    /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*==\s*([^\s;\\#]+)/u;
  const seen: string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = pattern.exec(line);
    if (match === null || normalize(match[1]!) !== wanted) continue;
    if (match[2] === version)
      return {
        digest: sha256(`${wanted}==${version}`),
        detail: `requirements.txt pins ${match[1]}==${version}`,
      };
    seen.push(match[2]!);
  }
  return seen.length === 0
    ? null
    : {
        detail: `requirements.txt pins ${name}==${seen.join(", ")}, not ${version}`,
      };
};

/** pypi: poetry.lock, else requirements.txt. */
export const pypiPin: Lookup = async (workspace, name, version) => {
  const poetry = await readIfPresent(workspace, "poetry.lock");
  const poetryFound = poetry === null ? null : poetryPin(poetry, name, version);
  if (poetryFound !== null && "digest" in poetryFound) return poetryFound;
  const requirements = await readIfPresent(workspace, "requirements.txt");
  const reqFound =
    requirements === null ? null : requirementsPin(requirements, name, version);
  if (reqFound !== null && "digest" in reqFound) return reqFound;
  const reasons = [poetryFound, reqFound].flatMap((found) =>
    found === null ? [] : [found.detail],
  );
  if (reasons.length > 0) return { detail: reasons.join("; ") };
  return poetry === null && requirements === null
    ? {
        detail:
          "neither poetry.lock nor requirements.txt found in the workspace",
      }
    : { detail: `poetry.lock and requirements.txt do not list ${name}` };
};

/** crates: a `[[package]]` of Cargo.lock. */
export const cratesPin: Lookup = async (workspace, name, version) => {
  const text = await readIfPresent(workspace, "Cargo.lock");
  if (text === null) return absent("Cargo.lock");
  const seen: string[] = [];
  for (const block of blocks(text)) {
    if (field(block, "name") !== name) continue;
    const have = field(block, "version");
    if (have === version)
      return {
        digest: sha256(`${name}@${version}:${field(block, "checksum") ?? ""}`),
        detail: `Cargo.lock pins ${name}@${version}`,
      };
    seen.push(String(have));
  }
  return seen.length === 0
    ? { detail: `Cargo.lock does not list ${name}` }
    : { detail: `Cargo.lock pins ${name}@${seen.join(", ")}, not ${version}` };
};

/** go: the `<module> <version> h1:` line of go.sum. */
export const goPin: Lookup = async (workspace, name, version) => {
  const text = await readIfPresent(workspace, "go.sum");
  if (text === null) return absent("go.sum");
  const seen: string[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const [module, have, hash] = line.trim().split(/\s+/u);
    if (module !== name || have === undefined || hash === undefined) continue;
    if (have === version)
      return {
        digest: sha256(line.trim()),
        detail: `go.sum pins ${name} ${version}`,
      };
    if (!have.endsWith("/go.mod")) seen.push(have);
  }
  return seen.length === 0
    ? { detail: `go.sum does not list ${name}` }
    : { detail: `go.sum pins ${name} ${seen.join(", ")}, not ${version}` };
};

const tag = (block: string, key: string): string | undefined =>
  new RegExp(`<${key}>\\s*([^<]*?)\\s*</${key}>`, "u").exec(block)?.[1];

/** maven: a `<dependency>` of pom.xml with `groupId:artifactId` as the name. */
export const mavenPin: Lookup = async (workspace, name, version) => {
  const text = await readIfPresent(workspace, "pom.xml");
  if (text === null) return absent("pom.xml");
  const seen: string[] = [];
  for (const [block] of text.matchAll(/<dependency>[\s\S]*?<\/dependency>/gu)) {
    if (`${tag(block, "groupId")}:${tag(block, "artifactId")}` !== name)
      continue;
    const have = tag(block, "version");
    if (have === version)
      return {
        digest: sha256(`${name}:${version}`),
        detail: `pom.xml pins ${name}:${version}`,
      };
    seen.push(String(have));
  }
  return seen.length === 0
    ? { detail: `pom.xml does not list a dependency ${name}` }
    : { detail: `pom.xml pins ${name}:${seen.join(", ")}, not ${version}` };
};
