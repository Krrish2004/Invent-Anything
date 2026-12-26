import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { err, ok } from "../../domain/result.js";
import {
  ON_DISK,
  PARENT,
  childOf,
  nestedWorkspaces,
} from "../../../tests/fixtures/invention/nestedWorkspaces.js";
import { childLedger } from "../../../tests/fixtures/invention/nestedWorkspacesRuns.js";
import {
  nestedChildFolder,
  nestedChildLedger,
  nestedLedgerIn,
} from "./InventionNestedChildFolder.js";

const MM = childOf("mm");
const failing = async () =>
  err(new AnalysisInputError("invent", { userMessage: "unreadable" }));

describe("nestedChildFolder", () => {
  it("asks the probe for the real folder and passes on whether to make it", async () => {
    const real = "/real/parent/mm";
    const nestedWorkspace = vi.fn(async () => ok(real));
    const { context } = nestedWorkspaces({ probe: { nestedWorkspace } });
    const made = await nestedChildFolder(context, PARENT, "mm", true);
    const found = await nestedChildFolder(context, PARENT, "mm", false);
    expect([made, found]).toEqual([ok(real), ok(real)]);
    expect(nestedWorkspace).toHaveBeenNthCalledWith(
      1,
      PARENT,
      "mm",
      "invent",
      true,
    );
    expect(nestedWorkspace).toHaveBeenNthCalledWith(
      2,
      PARENT,
      "mm",
      "invent",
      false,
    );
  });

  it("answers as the probe does: a missing folder, a made folder or a refusal", async () => {
    const env = nestedWorkspaces();
    const missing = await nestedChildFolder(env.context, PARENT, "mm", false);
    expect(missing).toEqual(ok(null));
    const made = await nestedChildFolder(env.context, PARENT, "mm", true);
    expect(made).toEqual(ok(MM));
    expect(env.folders.has(MM)).toBe(true);
    const { context } = nestedWorkspaces({
      probe: { nestedWorkspace: failing },
    });
    const refused = await nestedChildFolder(context, PARENT, "mm", true);
    expect(!refused.ok && refused.error.userMessage).toBe("unreadable");
  });

  it("joins the path when the probe cannot resolve folders", async () => {
    const env = nestedWorkspaces({ linked: false });
    const folder = await nestedChildFolder(env.context, PARENT, "mm", true);
    expect(folder).toEqual(ok(MM));
    expect(env.folders.size).toBe(0);
  });
});

describe("nestedLedgerIn", () => {
  it("reads past the store when the probe can", async () => {
    const env = nestedWorkspaces();
    const ledger = childLedger(ON_DISK);
    env.ledgers.set(MM, ledger);
    expect(await nestedLedgerIn(env.context, MM)).toEqual(ok(ledger));
    expect(await nestedLedgerIn(env.context, childOf("fs"))).toEqual(ok(null));
    expect(env.reads).toEqual([]);
  });

  it("reads through the store when the probe has no linked reader", async () => {
    const env = nestedWorkspaces({ linked: false });
    const ledger = childLedger();
    env.ledgers.set(MM, ledger);
    expect(await nestedLedgerIn(env.context, MM)).toEqual(ok(ledger));
    expect(env.reads).toEqual([MM]);
  });
});

describe("nestedChildLedger", () => {
  it("looks at a child's ledger without making its folder", async () => {
    const env = nestedWorkspaces();
    expect(await nestedChildLedger(env.context, PARENT, "mm")).toBeNull();
    expect(env.folders.size).toBe(0);
    const ledger = childLedger(ON_DISK);
    env.ledgers.set(MM, ledger);
    expect(await nestedChildLedger(env.context, PARENT, "mm")).toBe(ledger);
    expect(env.reads).toEqual([]);
  });

  it("is null for a path that cannot hold a nested invention", async () => {
    const env = nestedWorkspaces();
    env.ledgers.set(PARENT, childLedger(ON_DISK));
    expect(await nestedChildLedger(env.context, PARENT, ".")).toBeNull();
    expect(await nestedChildLedger(env.context, PARENT, "..")).toBeNull();
    expect(await nestedChildLedger(env.context, PARENT, ".ia/mm")).toBeNull();
  });

  it("is null for a folder the probe refuses and for a ledger that cannot be read", async () => {
    const refusing = nestedWorkspaces({ probe: { nestedWorkspace: failing } });
    const refused = await nestedChildLedger(refusing.context, PARENT, "mm");
    expect(refused).toBeNull();
    const env = nestedWorkspaces({ probe: { readLinkedLedger: failing } });
    env.ledgers.set(MM, childLedger());
    expect(await nestedChildLedger(env.context, PARENT, "mm")).toBeNull();
  });
});
