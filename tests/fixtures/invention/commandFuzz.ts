import type { InventionLedger } from "../../../src/domain/invention/inventionLedger.js";
import { applyInventionCommand } from "../../../src/domain/invention/inventionMethod.js";
import type { InventionCommand } from "../../../src/domain/invention/inventionMethod.js";
import { startInvention } from "../../../src/domain/invention/inventionUnderstanding.js";

/** A small seeded generator (mulberry32): the same seed gives the same sequence. */
export const seededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The name and goal a fuzzed invention starts with. */
export const fuzzStart = (seed: number) => ({
  name: `Fuzz ${seed}`,
  goal: `Fuzzed invention ${seed}`,
});

interface Pick {
  readonly below: (limit: number) => number;
  readonly of: <T>(items: readonly T[]) => T;
  readonly next: () => number;
  readonly chance: (p: number) => boolean;
}

const picker = (random: () => number): Pick => {
  let counter = 0;
  const below = (limit: number) => Math.floor(random() * limit);
  return {
    below,
    of: (items) => items[below(items.length)] as never,
    next: () => (counter += 1),
    chance: (p) => random() < p,
  };
};

const hex = (pick: Pick): string =>
  Array.from({ length: 64 }, () => pick.below(16).toString(16)).join("");
const sources = [{ basis: "observed" as const, reference: "fuzz" }];
const text = (pick: Pick, word: string) => `${word} ${pick.next()}`;
const knowledge = (pick: Pick) => ({
  what_it_is: text(pick, "A part"),
  what_it_does: text(pick, "Does a thing"),
  ...(pick.chance(0.3) && { how_it_works: text(pick, "Works so") }),
  sources,
});
const child = (pick: Pick) => ({
  title: text(pick, "Part"),
  goal: text(pick, "Do part"),
});
const file = (pick: Pick, suffix: string) => ({
  path: `src/f${pick.next()}${suffix}`,
  sha256: hex(pick),
  loc: 1 + pick.below(60),
});

type Make = (ids: readonly string[], pick: Pick) => InventionCommand;
type Decision = Extract<InventionCommand, { kind: "decide" }>["decision"];

const decision = (ids: readonly string[], pick: Pick): Decision => {
  const earlier = (): string[] => (pick.chance(0.4) ? [pick.of(ids)] : []);
  switch (pick.below(10)) {
    case 0:
    case 1:
      return {
        kind: "split",
        glue: text(pick, "Joins"),
        children: [child(pick), child(pick)],
        ...(pick.chance(0.3) && { depends_on: earlier() }),
        ...(pick.chance(0.4) && { integration: pick.of(["none", "tests"]) }),
      };
    case 2:
      return { kind: "atomic_fact", statement: text(pick, "Fact"), sources };
    case 3:
    case 4:
    case 5:
      return {
        kind: "buildable",
        interface: "export const f: () => void",
        approach: text(pick, "Direct"),
        test_plan: text(pick, "Cases"),
        estimated_loc: 1 + pick.below(120),
        depends_on: earlier(),
        ...(pick.chance(0.5) && { files: [`src/p${pick.next()}.ts`] }),
        ...(pick.chance(0.2) && { prior_art: text(pick, "Searched") }),
      };
    case 6:
      return {
        kind: "blocked",
        constraint: text(pick, "Law"),
        unblock_condition: pick.chance(0.5) ? text(pick, "Until") : null,
        // The decide request defaults invariant, so the app always supplies it.
        invariant: pick.chance(0.5),
        ...(pick.chance(0.5) && { best_achievable: text(pick, "Best") }),
      };
    case 7:
      return {
        kind: "regroup",
        title: text(pick, "Merged"),
        goal: text(pick, "Merge"),
        glue: text(pick, "Joins"),
        knowledge: knowledge(pick),
        second: child(pick),
      };
    case 8:
      return pick.chance(0.5)
        ? { kind: "swap", with: pick.of(ids) }
        : { kind: "integration", integration: pick.of(["none", "tests"]) };
    default:
      return { kind: "reopen" };
  }
};

const outcome = (pick: Pick) => {
  const passed = pick.chance(0.75);
  return {
    passed,
    files: Array.from({ length: 1 + pick.below(2) }, () => file(pick, ".ts")),
    test_files: [file(pick, ".test.ts")],
    test_command: ["npm", "test"],
    exit_code: passed ? 0 : 1,
    duration_ms: pick.below(5000),
    ...(pick.chance(0.3) && { interface_digest: hex(pick) }),
    ...(pick.chance(0.2) && { reused_from: hex(pick) }),
    ...(pick.chance(0.2) && {
      mutation: { mutants: 10, killed: pick.below(11), ignored: pick.below(3) },
    }),
  };
};

const makers: readonly (readonly [number, Make])[] = [
  [
    3,
    (ids, pick) => ({
      kind: "record_knowledge",
      node_id: pick.of(ids),
      knowledge: knowledge(pick),
    }),
  ],
  [
    6,
    (ids, pick) => ({
      kind: "decide",
      node_id: pick.of(ids),
      decision: decision(ids, pick),
    }),
  ],
  [
    4,
    (ids, pick) => ({
      kind: "record_build",
      node_id: pick.of(ids),
      outcome: outcome(pick),
    }),
  ],
  [
    1,
    (ids, pick) => ({
      kind: "insert",
      anchor: pick.of(ids),
      side: pick.of(["after", "before"]),
      title: text(pick, "Inserted"),
      goal: text(pick, "Insert"),
      ...(pick.chance(0.5) && { integration: pick.of(["none", "tests"]) }),
    }),
  ],
  [
    1,
    (ids, pick) => ({
      kind: "depend",
      node_id: pick.of(ids),
      on: pick.of(ids),
    }),
  ],
];

const candidate = (ledger: InventionLedger, pick: Pick): InventionCommand => {
  const ids = Object.keys(ledger.nodes);
  const open = ids.filter((id) => ledger.nodes[id]?.knowledge === null);
  if (open.length > 0 && pick.chance(0.5))
    return {
      kind: "record_knowledge",
      node_id: pick.of(open),
      knowledge: knowledge(pick),
    };
  const total = makers.reduce((sum, [weight]) => sum + weight, 0);
  let roll = pick.below(total);
  for (const [weight, make] of makers) {
    if (roll < weight) return make(ids, pick);
    roll -= weight;
  }
  return makers[0]![1](ids, pick);
};

const MAX_TRIES = 200;

/** Walk a fresh invention with `count` random commands that the domain accepts, of every kind. */
export const fuzzCommands = (
  seed: number,
  count: number,
): { commands: InventionCommand[]; ledger: InventionLedger } => {
  const pick = picker(seededRandom(seed));
  const { name, goal } = fuzzStart(seed);
  let ledger = startInvention(name, goal);
  const commands: InventionCommand[] = [];
  while (commands.length < count) {
    let accepted = false;
    for (let tries = 0; tries < MAX_TRIES && !accepted; tries += 1) {
      const command = candidate(ledger, pick);
      const applied = applyInventionCommand(ledger, command);
      if (!applied.ok) continue;
      ledger = applied.value;
      commands.push(command);
      accepted = true;
    }
    if (!accepted) break;
  }
  return { commands, ledger };
};
