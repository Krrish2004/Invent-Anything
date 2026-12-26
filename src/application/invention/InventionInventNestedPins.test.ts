import { describe, expect, it, vi } from "vitest";
import type { NestedLeaf } from "../../domain/invention/inventionNested.js";
import { nestedDigest } from "../../domain/invention/inventionNestedDigest.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { ok } from "../../domain/result.js";
import {
  ON_DISK,
  PARENT,
  childOf,
  nestedLeaf,
  nestedWorkspaces,
  parentLedger,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import {
  childLedger,
  childRun,
  nestedInput,
  nestedTally,
} from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import { nestedRound } from "./InventionInventNested.js";
import {
  settleNestedLeaf,
  type NestedRoundScope,
} from "./InventionInventNestedLeaf.js";
import type { NestedReverify } from "./InventionNestedChild.js";

const MM = childOf("mm");
const LEAF: NestedLeaf = { node_id: "1.1", path: "mm" };
const PINNED = {
  node_id: "1.1",
  path: "mm",
  phase: "complete",
  pinned: true,
};

type Env = ReturnType<typeof nestedWorkspaces>;

/** The workspaces of a parent whose leaf 1.1 is the nested invention in `mm`. */
const parent = (): Env => {
  const env = nestedWorkspaces();
  env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm")));
  return env;
};

/** Settle leaf 1.1 in one nested round over the parent's ledger. */
const settle = (
  env: Env,
  run: NestedRoundScope["run"],
  tally: NestedRoundScope["tally"],
) =>
  settleNestedLeaf(
    {
      context: env.context,
      request: nestedInput(),
      tally,
      run,
      ledger: parentLedger(nestedLeaf("mm")),
    },
    LEAF,
  );

/** The build the parent's ledger holds for leaf 1.1. */
const buildOf = (env: Env) => env.ledgers.get(PARENT)?.nodes["1.1"]?.build;

describe("settleNestedLeaf with a pin the submission refuses", () => {
  it("leaves a note, writes nothing and still counts a child that moved", async () => {
    const env = parent();
    const until = "2999-01-01T00:00:00Z";
    const claimed_at = "2026-01-01T00:00:00Z";
    const claim = { node_id: "1.1", agent: "someone", claimed_at };
    env.claims.set(PARENT, [{ ...claim, expires_at: until }]);
    const invent = childRun(env, childLedger(ON_DISK));
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0 }, tally);
    expect(settled).toEqual({ progressed: true });
    expect(tally.nested?.[0]).toMatchObject({ pinned: false, moved: true });
    expect(tally.refusals.get("1.1")).toBe(
      `nested invention in mm is not pinned: Node 1.1 is claimed by someone until ${until}.`,
    );
    expect(env.writes).toEqual([]);
  });
});

describe("settleNestedLeaf pins", () => {
  it("pins a child that is already complete, with no run", async () => {
    const env = parent();
    const child = childLedger(ON_DISK);
    env.ledgers.set(MM, child);
    const invent = childRun(env);
    const reverify = vi.fn<NestedReverify>(async () =>
      ok(projectInvention(child)),
    );
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0, reverify }, tally);
    expect(settled).toEqual({ progressed: true });
    expect(invent).not.toHaveBeenCalled();
    expect(reverify).not.toHaveBeenCalled();
    expect(tally.nested).toEqual([{ ...PINNED, moved: false }]);
    expect(buildOf(env)).toMatchObject({
      passed: true,
      files: [],
      test_files: [],
      pin: { digest: nestedDigest(child) },
    });
    // The round asked the pin once and the submission asked it again; only the pin was written.
    expect(env.pins).toEqual([MM, MM]);
    expect(env.writes).toEqual([PARENT]);
  });

  it("invents a new child, then pins it and clears the leaf's note", async () => {
    const env = parent();
    const child = childLedger(ON_DISK);
    const invent = childRun(env, child);
    const tally = nestedTally();
    tally.refusals.set("1.1", "the note of an earlier round");
    const settled = await settle(env, { invent, depth: 0 }, tally);
    expect(settled).toEqual({ progressed: true });
    expect(invent).toHaveBeenCalledTimes(1);
    expect(invent.mock.calls[0]?.[1].workspace).toBe(MM);
    expect(invent.mock.calls[0]?.[3]).toBe(1);
    expect(tally.nested).toEqual([{ ...PINNED, moved: true }]);
    expect(tally.refusals.size).toBe(0);
    expect(buildOf(env)?.pin?.digest).toBe(nestedDigest(child));
  });

  it("reverifies a complete child whose files changed, then pins it", async () => {
    const env = parent();
    const child = childLedger(ON_DISK);
    env.ledgers.set(MM, child);
    env.changed.add(MM);
    const invent = childRun(env);
    const reverify = vi.fn<NestedReverify>(async (_context, workspace) => {
      env.changed.delete(workspace);
      return ok(projectInvention(child));
    });
    const tally = nestedTally();
    const settled = await settle(env, { invent, depth: 0, reverify }, tally);
    expect(settled).toEqual({ progressed: true });
    expect(invent).not.toHaveBeenCalled();
    expect(reverify.mock.calls.map((call) => call[1])).toEqual([MM]);
    expect(tally.nested).toEqual([{ ...PINNED, moved: false }]);
    expect(buildOf(env)?.pin?.digest).toBe(nestedDigest(child));
  });
});

// These cases need the same requests applied as the ones above.
describe("nestedRound pins", () => {
  it("invents a new child, then pins it, and only the pin writes the parent's ledger", async () => {
    const env = parent();
    const child = childLedger(ON_DISK);
    const invent = childRun(env, child);
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(1));
    expect(tally.nested).toEqual([{ ...PINNED, moved: true }]);
    expect(tally.refusals.size).toBe(0);
    expect(buildOf(env)?.pin?.digest).toBe(nestedDigest(child));
    expect(env.writes).toEqual([PARENT]);
    expect(env.events).toMatchObject([
      { operation: "invent", event: "nested", done: 1, total: 1 },
    ]);
    // The leaf is complete and its child gives the pinned digest: the next round has no work.
    const again = await nestedRound(env.context, nestedInput(), tally, run);
    expect(again).toEqual(ok(0));
    expect(invent).toHaveBeenCalledTimes(1);
    expect(env.writes).toEqual([PARENT]);
  });

  it("pins in a later round what an earlier round left unfinished", async () => {
    const env = parent();
    const tally = nestedTally();
    const first = { invent: childRun(env, childLedger()), depth: 0 };
    await nestedRound(env.context, nestedInput(), tally, first);
    expect(tally.refusals.has("1.1")).toBe(true);
    const next = { invent: childRun(env, childLedger(ON_DISK)), depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, next);
    expect(result).toEqual(ok(1));
    expect(tally.nested?.map((row) => [row.pinned, row.moved])).toEqual([
      [false, true],
      [true, true],
    ]);
    expect(tally.refusals.size).toBe(0);
  });

  it("pins a complete leaf again when its child's digest moved", async () => {
    const env = nestedWorkspaces();
    const old = nestedDigest(childLedger(ON_DISK)) ?? "";
    const now = childLedger("b".repeat(64));
    env.ledgers.set(MM, now);
    env.ledgers.set(PARENT, parentLedger(nestedLeaf("mm", { pinned: old })));
    const invent = childRun(env);
    const tally = nestedTally();
    const run = { invent, depth: 0 };
    const result = await nestedRound(env.context, nestedInput(), tally, run);
    expect(result).toEqual(ok(1));
    expect(invent).not.toHaveBeenCalled();
    expect(buildOf(env)?.pin?.digest).toBe(nestedDigest(now));
    expect(buildOf(env)?.pin?.digest).not.toBe(old);
    expect(tally.nested).toEqual([{ ...PINNED, moved: false }]);
  });
});
