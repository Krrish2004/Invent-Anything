import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import {
  gatherFromHeader,
  type HeaderGatherRequest,
} from "./InventionGatherHeader.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import type { InventionReferenceFile } from "./InventionReferencePorts.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const WS = "/work/space";
const INSIDE = "/work/space/refs/demo.h";
const OUTSIDE = "/usr/include/linux/demo.h";
const OPERATION = "gather_invention_knowledge";
const SHA = "5e".repeat(32);
const TEXT = [
  "#define DEMO_MAX 16",
  "#define DEMO_FLAG (1 << 0)",
  "struct demo_rect { __le32 x; __le32 y; };",
  "",
].join("\n");
const FLAG = "#define DEMO_FLAG (1 << 0) /* = 1 */";
const CONSTANTS = `#define DEMO_MAX 16\n${FLAG}`;
const LAYOUT = "struct demo_rect { __le32 x; __le32 y; };";
/** The reference of the one source, for the path the header is cited by. */
const citing = (path: string, stated = "3 definitions"): string =>
  `${path} sha256 ${SHA} (${TEXT.length} bytes): ${stated}`;
const KNOWLEDGE = {
  what_it_is: `Thing: 3 of 3 definitions of the C header refs/demo.h (sha256 ${SHA}, ${TEXT.length} bytes), copied as written.`,
  what_it_does: CONSTANTS,
  how_it_works: LAYOUT,
  sources: [{ basis: "observed", reference: citing("refs/demo.h") }],
};

/** A reader that reports the text at the path it is asked for, or at `real` when a link was followed. */
const reading = (real?: string) =>
  vi.fn(async (path: string, _operation: string) =>
    ok<InventionReferenceFile>({
      path: real ?? path,
      sha256: SHA,
      bytes: TEXT.length,
      text: TEXT,
    }),
  );

const setup = (probe: object) => {
  const ledger = startInvention("Thing", "goal");
  const write = vi.fn(async (_ws: string, _next: InventionLedger) => ok(null));
  const store: InventionLedgerStore = {
    read: async () => ok(ledger),
    write,
  };
  const context: InventionServiceContext = {
    store,
    probe: probe as unknown as InventionBuildProbe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledger, write };
};

const request = (
  over: Partial<HeaderGatherRequest> = {},
): HeaderGatherRequest => ({
  workspace: WS,
  node_id: "1",
  header: INSIDE,
  apply: false,
  ...over,
});

/** The first issue path and the message of a refusal. */
const refusalOf = (result: Awaited<ReturnType<typeof gatherFromHeader>>) => {
  if (result.ok) throw new Error("the gather was not refused");
  expect(result.error).toBeInstanceOf(AnalysisInputError);
  const error = result.error as AnalysisInputError;
  return { path: error.issues[0]?.path, message: error.userMessage };
};

describe("gatherFromHeader", () => {
  it("drafts without apply, writes nothing and seals no bundle", async () => {
    const readReference = reading();
    const { context, ledger, write } = setup({ readReference });
    const result = await gatherFromHeader(context, request(), ledger, "Thing");
    if (!result.ok) throw result.error;
    expect(readReference).toHaveBeenCalledWith(INSIDE, OPERATION);
    expect(readReference.mock.contexts[0]).toBe(context.probe);
    expect(result.value.gathered).toEqual({
      draft: KNOWLEDGE,
      gaps: [],
      records: 3,
    });
    expect(result.value.gathered).not.toHaveProperty("bundle");
    expect(result.value.revision).toBe(1);
    expect(write).not.toHaveBeenCalled();
  });

  it("records the knowledge with the one observed source on apply", async () => {
    const { context, ledger, write } = setup({ readReference: reading() });
    const applied = request({ apply: true });
    const result = await gatherFromHeader(context, applied, ledger, "Thing");
    if (!result.ok) throw result.error;
    expect(result.value.gathered?.records).toBe(3);
    expect(result.value.revision).toBe(2);
    expect(write).toHaveBeenCalledTimes(1);
    const written = write.mock.calls[0]?.[1];
    expect(written?.nodes["1"]?.knowledge).toEqual(KNOWLEDGE);
  });

  it("cites a header by its path in the workspace, else by its real absolute path", async () => {
    const cite = async (header: string, real?: string) => {
      const { context, ledger } = setup({ readReference: reading(real) });
      const asked = request({ header });
      const result = await gatherFromHeader(context, asked, ledger, "Thing");
      if (!result.ok) throw result.error;
      return result.value.gathered?.draft.sources[0]?.reference;
    };
    expect(await cite(INSIDE)).toBe(citing("refs/demo.h"));
    expect(await cite(OUTSIDE)).toBe(citing(OUTSIDE));
    expect(await cite(INSIDE, OUTSIDE)).toBe(citing(OUTSIDE));
    expect(await cite("/links/demo.h", INSIDE)).toBe(citing("refs/demo.h"));
  });

  it("passes names on to the draft", async () => {
    const { context, ledger } = setup({ readReference: reading() });
    const named = request({ names: ["DEMO_F*", "nothing"] });
    const result = await gatherFromHeader(context, named, ledger, "Thing");
    if (!result.ok) throw result.error;
    const { gathered } = result.value;
    expect(gathered?.draft.what_it_does).toBe(FLAG);
    expect(gathered?.gaps).toEqual([
      "names: nothing in the header matches nothing",
    ]);
    expect(gathered?.records).toBe(1);
    expect(gathered?.draft.sources[0]?.reference).toBe(
      citing("refs/demo.h", "1 definition, names DEMO_F*, nothing"),
    );
  });
});

describe("gatherFromHeader refusals", () => {
  it("refuses when the probe has no reader of reference files", async () => {
    const { context, ledger, write } = setup({});
    const applied = request({ apply: true });
    const result = await gatherFromHeader(context, applied, ledger, "Thing");
    expect(refusalOf(result)).toEqual({
      path: ["header"],
      message:
        "This server cannot read a header: the probe lacks readReference.",
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("passes a reader error through", async () => {
    const failure = new AnalysisInputError(OPERATION, {
      userMessage: `Reference file "${OUTSIDE}" was not found.`,
    });
    const readReference = vi.fn(async () => err(failure));
    const { context, ledger, write } = setup({ readReference });
    const asked = request({ header: OUTSIDE, apply: true });
    const result = await gatherFromHeader(context, asked, ledger, "Thing");
    expect(result).toEqual(err(failure));
    expect(!result.ok && result.error).toBe(failure);
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses an apply that would record nothing, and still drafts without it", async () => {
    const { context, ledger, write } = setup({ readReference: reading() });
    const nothing = { names: ["nothing"] };
    const applied = request({ ...nothing, apply: true });
    const result = await gatherFromHeader(context, applied, ledger, "Thing");
    expect(refusalOf(result).path).toEqual(["apply"]);
    expect(write).not.toHaveBeenCalled();
    const asked = request(nothing);
    const drafted = await gatherFromHeader(context, asked, ledger, "Thing");
    if (!drafted.ok) throw drafted.error;
    expect(drafted.value.gathered?.records).toBe(0);
    expect(drafted.value.gathered?.gaps).toEqual([
      "names: nothing in the header matches nothing",
    ]);
  });

  it("passes expected_revision on to the recording", async () => {
    const { context, ledger, write } = setup({ readReference: reading() });
    const late = request({ apply: true, expected_revision: 7 });
    const stale = await gatherFromHeader(context, late, ledger, "Thing");
    const refusal = refusalOf(stale);
    expect(refusal.path).toEqual(["node_id"]);
    expect(refusal.message).toContain("revision 1, not 7");
    expect(write).not.toHaveBeenCalled();
    const current = request({ apply: true, expected_revision: 1 });
    const fresh = await gatherFromHeader(context, current, ledger, "Thing");
    expect(fresh.ok).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
