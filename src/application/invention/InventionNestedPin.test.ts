import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionExistingSource } from "../../domain/invention/inventionExistingSource.js";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { nestedDigest } from "../../domain/invention/inventionNestedDigest.js";
import {
  aBuild,
  bBuild,
  built,
  fact,
  hex,
  joined,
  ledgerOf,
  node,
  pair,
  pinned,
  two,
  unit,
  zod,
} from "../../domain/invention/inventionNestedDigest.fixture.js";
import { nestedPathProblem } from "../../domain/invention/inventionNestedSource.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { nestedPinOf, withNestedPins } from "./InventionNestedPin.js";

const W = "/w";
const MM = `${W}/mm`;
const SLAB = `${MM}/slab`;
const OP = "submit_invention_build";
const mm = { kind: "invention" as const, path: "mm" };
const FILES = ["src/a.c", "src/b.c", "tests/a.c"];
const DONE = "nested invention in mm is complete and unchanged";
const NOT_STARTED = "no invention has been started in mm";
const FIRST = "reverify the invention in mm first.";
type Ports = Record<string, unknown>;
type World = Record<string, InventionLedger>;

// The digests the fixture's builds recorded; a test edits a file by naming another digest for `<folder>/<path>`.
const recorded: Record<string, string> = {
  "src/a.c": hex("a"),
  "src/b.c": hex("b"),
  "tests/a.c": hex("1"),
};
const refusal = (userMessage: string) =>
  err(new AnalysisInputError(OP, { userMessage }));
const pinning = (digest: string) =>
  vi.fn(async () => ok({ digest, detail: "locked" }));

/** A finished nested invention whose leaf 1.2 pins the npm package zod with the digest `ddd…`. */
const withZod = (): InventionLedger =>
  ledgerOf(
    node("1", joined),
    node("1.1", unit, aBuild()),
    pinned("1.2", 3, hex("d")),
  );

/** A finished nested invention whose leaf 1.2 is itself a nested invention in `path`, pinned with `digest`. The leaf is a plain object cast to the node type, so this type-checks before the source union has the `invention` member. */
const holding = (path: string, digest: string): InventionLedger => {
  const source = { kind: "invention", path };
  const leaf = {
    ...pinned("1.2", 3, digest),
    decision: { ...unit, existing: { source } },
  } as unknown as InventionNode;
  return ledgerOf(node("1", joined), node("1.1", unit, aBuild()), leaf);
};

/** Folders nested one inside the next below W, the innermost the finished pair; each outer ledger pins the next one with its digest. */
const chain = (names: readonly string[]): World => {
  const world: World = {};
  let ledger = pair();
  for (const [index, name] of [...names.entries()].reverse()) {
    world[[W, ...names.slice(0, index + 1)].join("/")] = ledger;
    ledger = holding(name, nestedDigest(ledger) as string);
  }
  return world;
};

/** A probe over nested folders held in memory: `world` maps an absolute folder to the ledger in it, `ports` replaces or removes members. */
const setup = (
  world: World,
  ports: Ports = {},
  edits: Record<string, string> = {},
) => {
  const nestedWorkspace = vi.fn(async (workspace: string, path: string) =>
    ok(`${workspace}/${path}`),
  );
  const readLedger = vi.fn(async (dir: string) => ok(world[dir] ?? null));
  const sha = (dir: string, path: string): string =>
    edits[`${dir}/${path}`] ?? recorded[path] ?? hex("0");
  const measure = vi.fn(async (dir: string, paths: readonly string[]) =>
    ok(paths.map((path) => ({ path, sha256: sha(dir, path), loc: 5 }))),
  );
  const probe = {
    measure,
    runTest: vi.fn(),
    nestedWorkspace,
    readLinkedLedger: readLedger,
    ...ports,
  } as unknown as InventionBuildProbe;
  return { probe, measure, nestedWorkspace, readLedger };
};

/** The probe over one finished nested invention in W/mm: the fixture's pair. */
const overPair = (ports: Ports = {}, edits: Record<string, string> = {}) =>
  setup({ [MM]: pair() }, ports, edits);

/** Asks the nested pin for a folder of W and unwraps the answer, which is never an error result. */
const pin = async (
  probe: InventionBuildProbe,
  folder = "mm",
  depth?: number,
) => {
  const source = { ...mm, path: folder };
  const target = { workspace: W, source, operation: OP };
  const asked = depth === undefined ? target : { ...target, depth };
  const result = await nestedPinOf(probe, asked);
  if (!result.ok) throw result.error;
  return result.value;
};

describe("nestedPinOf", () => {
  const problems: [string, string][] = [
    [".", "is the workspace itself"],
    ["../mm", "leads out of it"],
    [".ia/x", 'has ".ia"'],
    ["a/build", 'has "build"'],
  ];

  it("pins a finished nested invention with the digest of its ledger, the same every time", async () => {
    const { probe, measure, nestedWorkspace, readLedger } = overPair();
    const found = await pin(probe);
    expect(found).toEqual({
      digest: nestedDigest(pair()),
      detail: `${DONE} (files: 3, pins: 0)`,
    });
    expect(nestedWorkspace).toHaveBeenCalledWith(W, "mm", OP);
    expect(readLedger).toHaveBeenCalledWith(MM, OP);
    expect(measure).toHaveBeenCalledWith(MM, FILES, OP);
    expect(await pin(probe)).toEqual(found);
  });

  it("asks for the normalized folder", async () => {
    const { probe, nestedWorkspace } = overPair();
    expect(await pin(probe, "./mm/")).toHaveProperty("digest");
    expect(nestedWorkspace).toHaveBeenCalledWith(W, "mm", OP);
  });

  it("keeps the detail of a pin within what the ledger records", async () => {
    const deep = Array.from({ length: 340 }, () => "ab").join("/");
    const { probe } = setup({ [`${W}/${deep}`]: pair() });
    const found = await pin(probe, deep);
    expect(found).toHaveProperty("digest", nestedDigest(pair()));
    expect(found.detail).toHaveLength(1000);
    expect(found.detail).not.toContain("\n");
  });

  it.each(problems)("refuses the folder %s", async (folder, problem) => {
    const { probe, nestedWorkspace, readLedger } = overPair();
    const found = await pin(probe, folder);
    expect(found).toEqual({ detail: nestedPathProblem(folder) });
    expect(found.detail).toContain(problem);
    expect(nestedWorkspace).not.toHaveBeenCalled();
    expect(readLedger).not.toHaveBeenCalled();
  });

  it("says that no invention has been started when the folder or its ledger is missing", async () => {
    const missing = overPair({ nestedWorkspace: async () => ok(null) });
    expect(await pin(missing.probe)).toEqual({ detail: NOT_STARTED });
    expect(missing.readLedger).not.toHaveBeenCalled();
    expect(await pin(setup({}).probe)).toEqual({ detail: NOT_STARTED });
  });

  it("adds the reason when the ledger cannot be read", async () => {
    const failure = refusal("Cannot read ledger: EACCES");
    const { probe, measure } = overPair({
      readLinkedLedger: async () => failure,
    });
    expect(await pin(probe)).toEqual({
      detail: `${NOT_STARTED}, or its ledger cannot be read (Cannot read ledger: EACCES)`,
    });
    expect(measure).not.toHaveBeenCalled();
  });

  it("gives the message of a folder that cannot be resolved", async () => {
    const message = 'Nested invention path "mm" is not a folder.';
    const { probe } = overPair({
      nestedWorkspace: async () => refusal(message),
    });
    expect(await pin(probe)).toEqual({ detail: message });
  });

  it("joins the folder to the workspace when the probe cannot resolve it", async () => {
    const dir = join(W, "mm");
    const ports = { nestedWorkspace: undefined };
    const { probe, readLedger } = setup({ [dir]: pair() }, ports);
    expect(await pin(probe)).toHaveProperty("digest", nestedDigest(pair()));
    expect(readLedger).toHaveBeenCalledWith(dir, OP);
  });

  it("says so when the server cannot read nested inventions", async () => {
    const { probe } = overPair({ readLinkedLedger: undefined });
    const { detail } = await pin(probe);
    expect(detail).toContain("cannot read nested inventions");
  });

  it("tells how far an unfinished nested invention is and what to do", async () => {
    const { probe, measure } = setup({ [MM]: two(aBuild(), null) });
    expect(await pin(probe)).toEqual({
      detail:
        "the invention in mm is not complete (1 of 2 leaves complete, phase building). Finish it with the same tools on that folder, then submit this node again with files [].",
    });
    expect(measure).not.toHaveBeenCalled();
  });
});

describe("nestedPinOf recorded files", () => {
  it("refuses a changed build file and names it", async () => {
    const { probe } = overPair({}, { [`${MM}/src/b.c`]: hex("c") });
    expect(await pin(probe)).toEqual({
      detail: `files of the invention in mm changed on disk since they were verified (src/b.c); ${FIRST}`,
    });
  });

  it("refuses a changed test file, which the digest does not cover", async () => {
    const { probe } = overPair({}, { [`${MM}/tests/a.c`]: hex("2") });
    const found = await pin(probe);
    expect(found).not.toHaveProperty("digest");
    expect(found.detail).toContain("(tests/a.c)");
  });

  it("names three changed files and counts the rest", async () => {
    const names = ["f1.c", "f2.c", "f3.c", "f4.c", "f5.c"];
    const many = Object.fromEntries(names.map((name) => [name, hex("a")]));
    const { probe } = setup({ [MM]: two(built(2, many), bBuild()) });
    const { detail } = await pin(probe);
    expect(detail).toContain("(f1.c, f2.c, f3.c and 2 more)");
    expect(detail).toContain(FIRST);
  });

  it("refuses a file that cannot be measured, with the reason", async () => {
    const message = 'File "src/a.c" does not exist in the workspace.';
    const { probe } = overPair({ measure: async () => refusal(message) });
    expect(await pin(probe)).toEqual({
      detail: `the files of the invention in mm cannot be measured (${message}); ${FIRST}`,
    });
  });

  it("refuses a recorded file that the measurement leaves out", async () => {
    const first = { path: "src/a.c", sha256: hex("a"), loc: 5 };
    const { probe } = overPair({ measure: async () => ok([first]) });
    expect(await pin(probe)).toEqual({
      detail: `files of the invention in mm changed on disk since they were verified (src/b.c, tests/a.c); ${FIRST}`,
    });
  });

  it("measures nothing for a nested invention that recorded no file", async () => {
    const facts = ledgerOf(node("1", fact));
    const { probe, measure } = setup({ [MM]: facts });
    expect(await pin(probe)).toEqual({
      digest: nestedDigest(facts),
      detail: `${DONE} (files: 0, pins: 0)`,
    });
    expect(measure).not.toHaveBeenCalled();
  });
});

describe("nestedPinOf pinned leaves", () => {
  const LOST =
    "node 1.2 of the invention in mm (npm package zod@4) is no longer pinned as recorded";
  const lost: [string, unknown, string][] = [
    [
      "another digest",
      ok({ digest: hex("e"), detail: "locked" }),
      "it pins with another digest now",
    ],
    [
      "no digest",
      ok({ detail: "the lock file pins zod@5" }),
      "the lock file pins zod@5",
    ],
    ["no pin", ok(null), "no pin found"],
    ["a failed lookup", refusal("npm is missing"), "npm is missing"],
  ];

  it("asks the probe's own pinOf in the nested folder", async () => {
    const pinOf = pinning(hex("d"));
    const { probe } = setup({ [MM]: withZod() }, { pinOf });
    expect(await pin(probe)).toEqual({
      digest: nestedDigest(withZod()),
      detail: `${DONE} (files: 2, pins: 1)`,
    });
    expect(pinOf).toHaveBeenCalledTimes(1);
    expect(pinOf).toHaveBeenCalledWith(MM, zod, OP);
  });

  it.each(lost)("refuses an inner pin with %s", async (_name, found, why) => {
    const pinOf = vi.fn(async () => found);
    const { probe } = setup({ [MM]: withZod() }, { pinOf });
    expect(await pin(probe)).toEqual({ detail: `${LOST} (${why}); ${FIRST}` });
  });

  it("refuses a pinned leaf when the probe has no pinOf", async () => {
    const { probe } = setup({ [MM]: withZod() });
    expect(await pin(probe)).toEqual({
      detail: `${LOST} (no pin found); ${FIRST}`,
    });
  });
});

describe("nestedPinOf below a nested invention", () => {
  it("pins a grandchild two levels down through its parent", async () => {
    const world = chain(["mm", "slab"]);
    const { probe, measure, readLedger } = setup(world);
    expect(await pin(probe)).toEqual({
      digest: nestedDigest(world[MM]!),
      detail: `${DONE} (files: 2, pins: 1)`,
    });
    expect(readLedger).toHaveBeenCalledWith(SLAB, OP);
    expect(measure).toHaveBeenCalledWith(SLAB, FILES, OP);
  });

  it("passes the detail of a changed grandchild up, with its folder from the top", async () => {
    const edits = { [`${SLAB}/src/b.c`]: hex("c") };
    const { probe } = setup(chain(["mm", "slab"]), {}, edits);
    expect(await pin(probe)).toEqual({
      detail:
        "files of the invention in mm/slab changed on disk since they were verified (src/b.c); reverify the invention in mm/slab first.",
    });
  });

  it("refuses a grandchild that pins with another digest than its parent recorded", async () => {
    const rebuilt = two(aBuild(), bBuild(hex("c")));
    const world = { ...chain(["mm", "slab"]), [SLAB]: rebuilt };
    const { probe } = setup(world, {}, { [`${SLAB}/src/b.c`]: hex("c") });
    expect(await pin(probe)).toEqual({
      detail: `node 1.2 of the invention in mm (nested invention in slab) is no longer pinned as recorded (it pins with another digest now); ${FIRST}`,
    });
  });

  it("pins three levels down and refuses a fourth", async () => {
    const three = setup(chain(["a", "b", "c"]));
    expect(await pin(three.probe, "a")).toHaveProperty("digest");
    expect(three.readLedger).toHaveBeenCalledWith(`${W}/a/b/c`, OP);
    const four = setup(chain(["a", "b", "c", "d"]));
    expect(await pin(four.probe, "a")).toEqual({
      detail:
        "nested inventions are more than 3 levels deep: a/b/c/d is at level 4. Build that part inside its parent invention instead.",
    });
    expect(four.readLedger).not.toHaveBeenCalledWith(`${W}/a/b/c/d`, OP);
  });

  it("counts from the depth it is given", async () => {
    const { probe, nestedWorkspace } = overPair();
    expect(await pin(probe, "mm", 3)).toHaveProperty("digest");
    nestedWorkspace.mockClear();
    const refused = await pin(probe, "mm", 4);
    expect(refused.detail).toContain("mm is at level 4");
    expect(nestedWorkspace).not.toHaveBeenCalled();
    const below = await pin(setup(chain(["mm", "slab"])).probe, "mm", 3);
    expect(below.detail).toContain("mm/slab is at level 4");
  });
});

describe("withNestedPins", () => {
  // A nested source is cast: the source union gains the `invention` member with a request of v22-nested-domain.
  const nested = (path: string) =>
    ({ ...mm, path }) as unknown as InventionExistingSource;

  it("pins a nested source through nestedPinOf, inner pins through the probe's own pinOf", async () => {
    const pinOf = pinning(hex("d"));
    const { probe } = setup({ [MM]: withZod() }, { pinOf });
    const found = await withNestedPins(probe).pinOf?.(W, nested("mm"), OP);
    expect(found).toEqual({
      ok: true,
      value: {
        digest: nestedDigest(withZod()),
        detail: `${DONE} (files: 2, pins: 1)`,
      },
    });
    expect(pinOf).toHaveBeenCalledTimes(1);
    expect(pinOf).toHaveBeenCalledWith(MM, zod, OP);
  });

  it("counts the depth below a wrapped probe", async () => {
    const { probe } = setup(chain(["a", "b", "c", "d"]));
    const found = await withNestedPins(probe).pinOf?.(W, nested("a"), OP);
    expect(found).toEqual({
      ok: true,
      value: { detail: expect.stringContaining("a/b/c/d is at level 4") },
    });
  });

  it("passes any other source to the probe's own pinOf once, with the same arguments", async () => {
    const answer = ok({ digest: hex("d"), detail: "locked" });
    const pinOf = vi.fn(async () => answer);
    const { probe, readLedger } = setup({}, { pinOf });
    expect(await withNestedPins(probe).pinOf?.(W, zod, OP)).toBe(answer);
    expect(pinOf).toHaveBeenCalledTimes(1);
    expect(pinOf).toHaveBeenCalledWith(W, zod, OP);
    expect(readLedger).not.toHaveBeenCalled();
  });

  it("finds no pin for another source when the probe has no pinOf", async () => {
    const wrapped = withNestedPins(setup({}).probe);
    expect(await wrapped.pinOf?.(W, zod, OP)).toEqual(ok(null));
  });

  it("keeps every other member the same function", () => {
    const { probe } = setup({}, { pinOf: vi.fn(), listTests: vi.fn() });
    const before = probe as unknown as Record<string, unknown>;
    const after = withNestedPins(probe) as unknown as Record<string, unknown>;
    expect(Object.keys(after)).toEqual(Object.keys(before));
    expect(after.pinOf).not.toBe(before.pinOf);
    for (const [name, member] of Object.entries(before))
      if (name !== "pinOf") expect(after[name], name).toBe(member);
  });
});
