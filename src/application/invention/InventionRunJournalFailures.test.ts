import { describe, expect, it } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionRunRow } from "../../domain/invention/inventionRunJournal.js";
import { err, ok } from "../../domain/result.js";
import {
  journaledFailures,
  type RunJournalContext,
} from "./InventionRunJournal.js";

const WS = "/work/failures";
const DECISION = { kind: "buildable", depends_on: [] };

const refusal = (userMessage: string) =>
  err(new AnalysisInputError("test", { userMessage }));
/** The journal row of a build of this node that failed. */
const failed = (node_id: string): InventionRunRow => ({
  at: "2026-11-27T10:00:00.000Z",
  operation: "dispatch_invention",
  kind: "builder",
  node_id,
  attempts: 1,
  ok: false,
  reason: `${node_id} broke`,
});
/** A ledger whose `open` nodes have no decision and whose `decided` nodes have one. */
const ledgerOf = (
  open: readonly string[],
  decided: readonly string[] = [],
): InventionLedger => {
  const nodes = Object.fromEntries([
    ...open.map((id) => [id, { node_id: id, decision: null }]),
    ...decided.map((id) => [id, { node_id: id, decision: DECISION }]),
  ]);
  return { nodes } as unknown as InventionLedger;
};

type Port = "journal" | "ledger";

/** What the fake store holds, the ports that refuse (`fail`), and `journal: false` for a store that keeps none. */
interface Options {
  readonly rows?: readonly InventionRunRow[];
  readonly ledger?: InventionLedger;
  readonly fail?: readonly Port[];
  readonly journal?: boolean;
}

/** What `journaledFailures` returns for such a store, and how often it read each file. */
const failuresOf = async (options: Options) => {
  const reads = { journal: 0, ledger: 0 };
  const fails = (port: Port) => options.fail?.includes(port) === true;
  const store = {
    read: async () => {
      reads.ledger += 1;
      if (fails("ledger")) return refusal("Cannot read ledger: EACCES");
      return ok(options.ledger ?? null);
    },
    ...(options.journal !== false && {
      readRunRows: async () => {
        reads.journal += 1;
        if (fails("journal")) return refusal("Cannot read journal: EACCES");
        return ok({ rows: options.rows ?? [] });
      },
    }),
  };
  const context = { store } as unknown as RunJournalContext;
  const failures = await journaledFailures(context, WS, "plan_invention");
  return { failures: [...failures], reads };
};

describe("journaledFailures", () => {
  const rows = [failed("1.1"), failed("1.2")];

  it("gives the reason of each open node whose last journaled build failed", async () => {
    const ledger = ledgerOf(["1.1", "1.2"], ["1"]);
    const { failures, reads } = await failuresOf({ rows, ledger });
    expect(failures).toEqual([
      ["1.1", "1.1 broke"],
      ["1.2", "1.2 broke"],
    ]);
    expect(reads).toEqual({ journal: 1, ledger: 1 });
  });

  it("leaves out a node that has a decision when the call starts", async () => {
    const ledger = ledgerOf(["1.2"], ["1", "1.1"]);
    const { failures } = await failuresOf({ rows, ledger });
    expect(failures).toEqual([["1.2", "1.2 broke"]]);
  });

  it("leaves out a node that is gone, so a new node that takes its id is not told of the failure", async () => {
    const { failures } = await failuresOf({ rows, ledger: ledgerOf(["1"]) });
    expect(failures).toEqual([]);
  });

  it("is empty without a journal and when the journal cannot be read, and reads no ledger", async () => {
    const ledger = ledgerOf(["1.1", "1.2"]);
    const none = await failuresOf({ rows, ledger, journal: false });
    expect(none.failures).toEqual([]);
    expect(none.reads).toEqual({ journal: 0, ledger: 0 });
    const broken = await failuresOf({ rows, ledger, fail: ["journal"] });
    expect(broken.failures).toEqual([]);
    expect(broken.reads).toEqual({ journal: 1, ledger: 0 });
  });

  it("reads no ledger when the journal holds no failure", async () => {
    const ledger = ledgerOf(["1.1"]);
    const passed = [failed("1.1"), { ...failed("1.1"), ok: true }];
    const later = await failuresOf({ rows: passed, ledger });
    expect(later.failures).toEqual([]);
    expect(later.reads).toEqual({ journal: 1, ledger: 0 });
    expect((await failuresOf({ ledger })).reads.ledger).toBe(0);
  });

  it("is empty without a ledger and when the ledger cannot be read", async () => {
    const missing = await failuresOf({ rows });
    expect(missing.failures).toEqual([]);
    expect(missing.reads).toEqual({ journal: 1, ledger: 1 });
    const ledger = ledgerOf(["1.1", "1.2"]);
    const broken = await failuresOf({ rows, ledger, fail: ["ledger"] });
    expect(broken.failures).toEqual([]);
    expect(broken.reads).toEqual({ journal: 1, ledger: 1 });
  });
});
