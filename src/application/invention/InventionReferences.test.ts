import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { citationProblemsOf, referencesOf } from "./InventionReferences.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const OPERATION = "plan_invention";
const SHA = "5e".repeat(32);

const contextOf = (probe: object): InventionServiceContext => ({
  store: {} as unknown as InventionLedgerStore,
  probe: probe as unknown as InventionBuildProbe,
  queue: new WorkspaceQueue(),
});

const refused = () =>
  err(new AnalysisInputError("measure", { userMessage: "cannot read" }));

/** What the real measure port reports for a file, with a line count taken from the path. */
const measuredAt = (path: string) => ({
  path,
  sha256: SHA,
  loc: path.length,
  measure: "whole",
});

/** A measure port that reports every path it is given and refuses a call that names an unreadable one. */
const measuring = (unreadable: readonly string[] = []) =>
  vi.fn(async (_workspace: string, paths: readonly string[]) => {
    if (paths.some((path) => unreadable.includes(path))) return refused();
    return ok(paths.map((path) => measuredAt(path)));
  });

const listing = (paths: readonly string[]) => vi.fn(async () => ok(paths));

/** The paths the measure port was asked for, call after call. */
const asked = (measure: ReturnType<typeof measuring>): string[] =>
  measure.mock.calls.flatMap((call) => call[1]);

describe("referencesOf", () => {
  it("gives no references when the probe cannot list files", async () => {
    const measure = measuring();
    const found = await referencesOf(contextOf({ measure }), WS, OPERATION);
    expect(found).toEqual([]);
    expect(measure).not.toHaveBeenCalled();
  });

  it("measures only the files under refs/, in code point order", async () => {
    const listFiles = listing([
      "src/main.c",
      "refs/virtio_pci.h",
      "Makefile",
      "refs/Z.h",
      "./refs/Z.h",
      "refsx/a.h",
      "refs/pci/ids.h",
      "docs/refs/b.h",
    ]);
    const measure = measuring();
    const context = contextOf({ listFiles, measure });
    expect(await referencesOf(context, WS, OPERATION)).toEqual([
      { path: "refs/Z.h", sha256: SHA, loc: 8 },
      { path: "refs/pci/ids.h", sha256: SHA, loc: 14 },
      { path: "refs/virtio_pci.h", sha256: SHA, loc: 17 },
    ]);
    expect(listFiles).toHaveBeenCalledWith(WS, OPERATION);
    expect(measure).toHaveBeenCalledWith(WS, ["refs/Z.h"], OPERATION);
    expect(asked(measure)).toEqual([
      "refs/Z.h",
      "refs/pci/ids.h",
      "refs/virtio_pci.h",
    ]);
  });

  it("takes the first 32 files unless the caller asks for more", async () => {
    const names = Array.from(
      { length: 40 },
      (_, index) => `refs/f${String(index).padStart(2, "0")}.h`,
    );
    const listFiles = listing([...names].reverse());
    const measure = measuring();
    const context = contextOf({ listFiles, measure });
    const found = await referencesOf(context, WS, OPERATION);
    expect(found.map((file) => file.path)).toEqual(names.slice(0, 32));
    expect(asked(measure)).toEqual(names.slice(0, 32));
    const all = await referencesOf(context, WS, OPERATION, 64);
    expect(all.map((file) => file.path)).toEqual(names);
  });

  it("gives no references when the listing fails", async () => {
    const measure = measuring();
    const listFiles = vi.fn(async () => refused());
    const context = contextOf({ listFiles, measure });
    expect(await referencesOf(context, WS, OPERATION)).toEqual([]);
    expect(measure).not.toHaveBeenCalled();
  });

  it("gives no references when no file can be measured", async () => {
    const listFiles = listing(["refs/a.h", "refs/b.h"]);
    const measure = vi.fn(async () => refused());
    const context = contextOf({ listFiles, measure });
    expect(await referencesOf(context, WS, OPERATION)).toEqual([]);
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it("leaves out a file that cannot be measured and keeps the others", async () => {
    const listFiles = listing(["refs/a.h", "refs/big.pdf", "refs/c.h"]);
    const measure = measuring(["refs/big.pdf"]);
    const context = contextOf({ listFiles, measure });
    const found = await referencesOf(context, WS, OPERATION);
    expect(found.map((file) => file.path)).toEqual(["refs/a.h", "refs/c.h"]);
  });

  it("leaves out a link that leaves refs/ and lists a file once", async () => {
    const targets: Record<string, string> = {
      "refs/link.h": "src/real.h",
      "refs/same.h": "refs/a.h",
    };
    const listFiles = listing(["refs/a.h", "refs/link.h", "refs/same.h"]);
    const measure = async (_workspace: string, paths: readonly string[]) =>
      ok(paths.map((path) => measuredAt(targets[path] ?? path)));
    const context = contextOf({ listFiles, measure });
    expect(await referencesOf(context, WS, OPERATION)).toEqual([
      { path: "refs/a.h", sha256: SHA, loc: 8 },
    ]);
  });

  it("leaves out hidden files under refs/", async () => {
    const listFiles = listing(["refs/.gitkeep", "refs/a.h", "refs/.DS_Store"]);
    const measure = measuring();
    const context = contextOf({ listFiles, measure });
    const found = await referencesOf(context, WS, OPERATION);
    expect(found.map((file) => file.path)).toEqual(["refs/a.h"]);
    expect(asked(measure)).toEqual(["refs/a.h"]);
  });
});

/** A ledger whose root records knowledge with one source per given text. */
const ledgerCiting = (...references: string[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: {
    "1": {
      node_id: "1",
      title: "Driver",
      goal: "g",
      knowledge: {
        what_it_is: "a display driver",
        what_it_does: "draws pixels",
        sources: references.map((reference) => ({
          basis: "observed" as const,
          reference,
        })),
      },
      decision: null,
      build: null,
    },
  },
});

describe("citationProblemsOf", () => {
  const VERIFY = "verify_invention";
  const ledger = ledgerCiting("refs/a.h", `refs/gone.h sha256 ${SHA}`);
  const gone = "Node 1 cites refs/gone.h, which is not in the workspace.";

  it("reports nothing when the probe cannot list files", async () => {
    const measure = measuring();
    const context = contextOf({ measure });
    expect(await citationProblemsOf(context, WS, ledger, VERIFY)).toEqual([]);
    expect(measure).not.toHaveBeenCalled();
  });

  it("reports nothing when the listing fails", async () => {
    const measure = measuring();
    const listFiles = vi.fn(async () => refused());
    const context = contextOf({ listFiles, measure });
    expect(await citationProblemsOf(context, WS, ledger, VERIFY)).toEqual([]);
    expect(measure).not.toHaveBeenCalled();
  });

  it("names a cited file that the listed workspace does not hold", async () => {
    const listFiles = listing(["src/main.c", "refs/a.h"]);
    const measure = measuring();
    const context = contextOf({ listFiles, measure });
    const lines = await citationProblemsOf(context, WS, ledger, VERIFY);
    expect(lines).toEqual([gone]);
    expect(listFiles).toHaveBeenCalledWith(WS, VERIFY);
    expect(measure).not.toHaveBeenCalled();
  });

  it("names every cited file when the workspace has no references", async () => {
    const listFiles = listing([]);
    const context = contextOf({ listFiles, measure: measuring() });
    expect(await citationProblemsOf(context, WS, ledger, VERIFY)).toEqual([
      "Node 1 cites refs/a.h, which is not in the workspace.",
      gone,
    ]);
  });

  it("keeps a listed but unreadable citation distinct from a missing file", async () => {
    const listFiles = listing(["refs/a.h"]);
    const measure = measuring(["refs/a.h"]);
    const context = contextOf({ listFiles, measure });
    const withDigest = ledgerCiting(`refs/a.h sha256 ${SHA}`, "refs/gone.h");
    expect(await citationProblemsOf(context, WS, withDigest, VERIFY)).toEqual([
      gone,
    ]);
    expect(asked(measure)).toEqual(["refs/a.h"]);
  });

  it("checks against every reference file, past the first 32", async () => {
    const names = Array.from(
      { length: 40 },
      (_, index) => `refs/f${String(index).padStart(2, "0")}.h`,
    );
    const listFiles = listing(names);
    const measure = measuring();
    const context = contextOf({ listFiles, measure });
    const cited = ledgerCiting(
      "refs/f39.h",
      `refs/f38.h sha256 ${"0".repeat(64)}`,
    );
    expect(await citationProblemsOf(context, WS, cited, VERIFY)).toEqual([
      "Node 1 cites refs/f38.h with sha256 000000000000, but the file has sha256 5e5e5e5e5e5e.",
    ]);
    expect(asked(measure)).toEqual(["refs/f38.h"]);
  });
});
