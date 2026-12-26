import { realpath } from "node:fs/promises";

import type { InventionRegistry } from "../application/invention/InventionExistingPorts.js";
import type { AnalysisError } from "../domain/analysisErrorBase.js";
import { AnalysisInputError } from "../domain/analysisErrorCore.js";
import { inventionExistingSourceSchema } from "../domain/invention/inventionExistingSource.js";
import type { InventionPriorArt } from "../domain/invention/inventionMaintenanceResults.js";
import { err, ok, type Result } from "../domain/result.js";
import {
  localCandidates,
  type LocalSources,
  type PriorArtCandidate,
} from "./InventionPriorArtLocal.js";
import {
  remoteCandidates,
  type FetchFunction,
} from "./InventionPriorArtRemote.js";

/** Local metadata sources and an optional transport override for configured registries. */
export interface PriorArtDeps extends LocalSources {
  readonly fetch?: FetchFunction;
}

const MAX_HITS = 10;
const MAX_PROVIDES = 300;

interface Scored {
  readonly candidate: PriorArtCandidate;
  readonly score: number;
  readonly named: number;
}

/** Words found in the name or description; a joined adjacent pair in the name counts both its words. */
const scoreOf = (
  candidate: PriorArtCandidate,
  words: readonly string[],
): Scored => {
  const name = candidate.name.toLowerCase();
  const description = candidate.description?.toLowerCase() ?? "";
  const inName = new Set(words.filter((w) => name.includes(w)));
  const matched = new Set(inName);
  for (const w of words) if (description.includes(w)) matched.add(w);
  words.slice(1).forEach((word, i) => {
    const before = words[i] ?? "";
    const joined = [
      `${before}${word}`,
      `${before}-${word}`,
      `${before}_${word}`,
    ];
    if (joined.some((j) => name.includes(j))) {
      for (const w of [before, word]) {
        inName.add(w);
        matched.add(w);
      }
    }
  });
  return { candidate, score: matched.size, named: inName.size };
};

const toPriorArt = async (
  item: Scored,
): Promise<InventionPriorArt | undefined> => {
  const source = inventionExistingSourceSchema.safeParse(
    await item.candidate.source(),
  );
  if (!source.success) return undefined;
  const provides = (item.candidate.description ?? item.candidate.name)
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_PROVIDES);
  return { source: source.data, provides, why: item.candidate.why };
};

const takeHits = async (
  ranked: readonly Scored[],
): Promise<InventionPriorArt[]> => {
  const hits = new Map<string, InventionPriorArt>();
  for (const candidate of ranked) {
    const hit = await toPriorArt(candidate);
    if (hit === undefined) continue;
    const key = JSON.stringify(hit.source);
    if (!hits.has(key)) hits.set(key, hit);
    if (hits.size === MAX_HITS) break;
  }
  return [...hits.values()];
};

/**
 * Existing software that may already do a job, ranked by matched words and
 * capped at 10. Local discovery reads metadata without subprocesses.
 * Registry lookup runs only for the registries named by the caller.
 */
export const findPriorArt = async (
  workspace: string,
  query: {
    readonly words: readonly string[];
    readonly registries: readonly InventionRegistry[];
  },
  operation: string,
  deps: PriorArtDeps = {},
): Promise<Result<readonly InventionPriorArt[], AnalysisError>> => {
  let root: string;
  try {
    root = await realpath(workspace);
  } catch {
    return err(
      new AnalysisInputError(operation, {
        userMessage: "The workspace folder does not exist.",
      }),
    );
  }
  const words = [...new Set(query.words.map((w) => w.toLowerCase()))].filter(
    (w) => w !== "",
  );
  if (words.length === 0) return ok([]);
  const local = await localCandidates(root, deps);
  const remote =
    query.registries.length === 0
      ? []
      : await remoteCandidates(words, query.registries, deps.fetch ?? fetch);
  const scored = [...local, ...remote].map((c) => scoreOf(c, words));
  const ranked = scored
    .filter((s) => s.score > 0 || !s.candidate.local)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.named - a.named ||
        Number(b.candidate.local) - Number(a.candidate.local) ||
        a.candidate.name.localeCompare(b.candidate.name),
    );
  return ok(await takeHits(ranked));
};
