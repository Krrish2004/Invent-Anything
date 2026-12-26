import { describe, expect, it, vi } from "vitest";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { DefectRow } from "../../domain/invention/inventionDefects.js";
import { formatDiffReport } from "../../domain/invention/inventionDiff.js";
import { isFlakyRefusal } from "../../domain/invention/inventionFlake.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { subtreeDigest } from "../../domain/invention/inventionMount.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import { submitBuildInWorkspace } from "./InventionBuildSubmission.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import { startInWorkspace } from "./InventionStartCommit.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

type StoreLock = NonNullable<InventionLedgerStore["lock"]>;

const WS = "/work/space";
const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
const setup = () => {
  const ledgers = new Map<string, InventionLedger>();
  const write = vi.fn(async (ws: string, ledger: InventionLedger) => {
    ledgers.set(ws, ledger);
    return ok(null);
  });
  const store: InventionLedgerStore = {
    read: async (ws) => ok(ledgers.get(ws) ?? null),
    write,
  };
  const measure = vi.fn(async (_ws: string, paths: readonly string[]) =>
    ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
  );
  const runTest = vi.fn(async () => ok(passRun));
  const probe: InventionBuildProbe = { measure, runTest };
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  return { context, ledgers, write, measure, runTest };
};
const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
const buildable = (
  node_id: string,
  depends_on: string[] = [],
  files?: string[],
) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on,
    ...(files !== undefined && { files }),
  },
});
const split = {
  kind: "decide" as const,
  node_id: "1",
  decision: {
    kind: "split" as const,
    glue: "join",
    children: [
      { title: "Left", goal: "l" },
      { title: "Right", goal: "r" },
    ],
  },
};
const submit = (node_id: string, file: string) => ({
  workspace: WS,
  node_id,
  files: [file],
  test_files: ["t.test.ts"],
  edited_files: [],
  require_red: false,
  test_command: ["true"],
  timeout_ms: 1000,
});
const accepted = (result: { ok: boolean; error?: unknown }) =>
  expect(result.ok, String(result.error)).toBe(true);
const rootLeaf = async (files?: string[]) => {
  const state = setup();
  await startInWorkspace(state.context, {
    workspace: WS,
    name: "T",
    goal: "g",
  });
  accepted(await changeInWorkspace(state.context, scope, know("1")));
  accepted(
    await changeInWorkspace(state.context, scope, buildable("1", [], files)),
  );
  return state;
};
const splitTree = async () => {
  const state = setup();
  const { context } = state;
  await startInWorkspace(context, { workspace: WS, name: "T", goal: "g" });
  for (const command of [know("1"), split, know("1.1"), know("1.2")])
    accepted(await changeInWorkspace(context, scope, command));
  accepted(await changeInWorkspace(context, scope, buildable("1.1")));
  accepted(await changeInWorkspace(context, scope, buildable("1.2")));
  return state;
};
const message = (result: { ok: boolean; error?: unknown }) =>
  result.error instanceof AnalysisInputError ? result.error.userMessage : "";

describe("submitBuildInWorkspace", () => {
  it("records a passing leaf build and completes the node", async () => {
    const { context, ledgers } = await rootLeaf();
    const result = await submitBuildInWorkspace(context, submit("1", "a.ts"));
    expect(result.ok && result.value.build?.passed).toBe(true);
    expect(result.ok && result.value.node?.status).toBe("complete");
    expect(ledgers.get(WS)?.nodes["1"]?.build).toBeDefined();
  });

  it("returns ok with a failed report and records the attempt", async () => {
    const { context, runTest, ledgers } = await rootLeaf();
    const store: InventionLedgerStore = {
      ...context.store,
      readConfig: async () => ok({ test_runner: { command: ["true"] } }),
    };
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = await submitBuildInWorkspace(
      { ...context, store },
      submit("1", "a.ts"),
    );
    expect(result.ok && result.value.build?.passed).toBe(false);
    expect(result.ok && result.value.node?.status).not.toBe("complete");
    expect(ledgers.get(WS)?.nodes["1"]?.build).toBeDefined();
    expect(runTest).toHaveBeenCalledTimes(1);
  });

  it("returns a flaky refusal before review or recording", async () => {
    const { context, runTest, ledgers } = await rootLeaf();
    const before = ledgers.get(WS);
    const gate = vi.fn(async () => null);
    const store: InventionLedgerStore = {
      ...context.store,
      readConfig: async () => ok({ test_limits: {} }),
    };
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    const result = await submitBuildInWorkspace(
      { ...context, store },
      submit("1", "a.ts"),
      undefined,
      gate,
    );
    expect(!result.ok && isFlakyRefusal(result.error)).toBe(true);
    expect(runTest).toHaveBeenCalledTimes(2);
    expect(ledgers.get(WS)).toBe(before);
    expect(gate).not.toHaveBeenCalled();
  });

  it("records differential defects only after committing a verdict", async () => {
    const { context, runTest, ledgers } = await rootLeaf();
    const rows: DefectRow[] = [];
    const store: InventionLedgerStore = {
      ...context.store,
      readConfig: async () => ok({ test_limits: { retries: 0 } }),
      readDefects: async () => ok({ rows: [...rows] }),
      appendDefects: async (_workspace, next) => {
        expect(ledgers.get(WS)?.nodes["1"]?.build?.passed).toBe(
          next[0]?.state === "closed",
        );
        rows.push(...next);
        return ok(null);
      },
    };
    const request = {
      ...submit("1", "a.ts"),
      test_command: ["rea", "invention-diff", "--corpus", "corpus/*.src"],
    };
    const oracle = { code: 0, stdout: "ok", timedOut: false };
    const output_tail = formatDiffReport(
      [
        {
          file: "corpus/a.src",
          reason: "first difference at line 1",
          subject: { ...oracle, stdout: "different" },
          oracle,
        },
      ],
      1,
    );
    runTest.mockResolvedValueOnce(
      ok({ ...passRun, exit_code: 1, output_tail }),
    );
    const configured = { ...context, store };
    const failed = await submitBuildInWorkspace(configured, request);
    expect(failed.ok && failed.value.build?.passed).toBe(false);
    expect(runTest).toHaveBeenCalledTimes(1);
    expect(rows).toMatchObject([
      {
        state: "open",
        node_id: "1",
        case: "corpus/a.src",
        command: ["rea", "invention-diff", "--corpus", "corpus/a.src"],
      },
    ]);
    accepted(await submitBuildInWorkspace(configured, request));
    expect(rows[1]).toMatchObject({ state: "closed", note: "passes now" });
  });

  it("refuses an inadmissible build without writing or running the test", async () => {
    const { context, write, runTest } = await splitTree();
    const writes = write.mock.calls.length;
    const result = await submitBuildInWorkspace(context, submit("1", "c.ts"));
    expect(result.ok).toBe(false);
    expect(runTest).not.toHaveBeenCalled();
    expect(write.mock.calls.length).toBe(writes);
  });

  it("refuses a workspace without an invention", async () => {
    const { context } = setup();
    const result = await submitBuildInWorkspace(context, submit("1", "a.ts"));
    expect(message(result)).toContain("start_invention");
  });

  it("refuses a submit whose upstream was rebuilt during verification", async () => {
    const { context, ledgers, runTest } = await splitTree();
    await submitBuildInWorkspace(context, submit("1.1", "a.ts"));
    await submitBuildInWorkspace(context, submit("1.2", "b.ts"));
    let stored: InventionLedger | undefined;
    runTest.mockImplementationOnce(async () => {
      const current = ledgers.get(WS) as InventionLedger;
      const child = current.nodes["1.1"];
      if (child?.build == null) throw new Error("child must be built");
      stored = {
        ...current,
        revision: current.revision + 1,
        nodes: {
          ...current.nodes,
          "1.1": { ...child, build: { ...child.build, build_id: 99 } },
        },
      };
      ledgers.set(WS, stored);
      return ok(passRun);
    });
    const result = await submitBuildInWorkspace(context, submit("1", "c.ts"));
    expect(result.ok).toBe(false);
    expect(message(result)).toBe(
      "An upstream node was rebuilt while this build ran; submit it again.",
    );
    expect(ledgers.get(WS)).toBe(stored);
  });
});

describe("submitBuildInWorkspace locking and revision", () => {
  it("refuses a stale expected_revision and writes nothing", async () => {
    const { context, write, ledgers } = await rootLeaf();
    const writes = write.mock.calls.length;
    const revision = ledgers.get(WS)?.revision ?? 0;
    const result = await submitBuildInWorkspace(context, {
      ...submit("1", "a.ts"),
      expected_revision: revision + 5,
    });
    expect(result.ok).toBe(false);
    expect(message(result)).toContain(`revision ${revision}`);
    expect(write.mock.calls.length).toBe(writes);
  });

  it("accepts a matching expected_revision", async () => {
    const { context, ledgers } = await rootLeaf();
    const result = await submitBuildInWorkspace(context, {
      ...submit("1", "a.ts"),
      expected_revision: ledgers.get(WS)?.revision ?? 0,
    });
    accepted(result);
  });

  it("runs the record section under the store lock", async () => {
    const { context } = await rootLeaf();
    const lock = vi.fn();
    const held: StoreLock = (workspace, operation, task) => {
      lock(workspace, operation, task);
      return task();
    };
    const locked = { ...context, store: { ...context.store, lock: held } };
    accepted(await submitBuildInWorkspace(locked, submit("1", "a.ts")));
    expect(lock).toHaveBeenCalledTimes(1);
    expect(lock.mock.calls[0]?.[0]).toBe(WS);
    expect(lock.mock.calls[0]?.[1]).toBe("submit_invention_build");
  });
});

describe("submitBuildInWorkspace claims", () => {
  const claim = (
    node_id: string,
    agent: string,
    ttl = 60_000,
  ): InventionClaim => ({
    node_id,
    agent,
    claimed_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + ttl).toISOString(),
  });
  const withClaims = async (initial: InventionClaim[]) => {
    const state = await rootLeaf();
    let claims = initial;
    const readClaims = vi.fn(async () => ok(claims));
    const writeClaims = vi.fn(
      async (_ws: string, next: readonly InventionClaim[]) => {
        claims = [...next];
        return ok(null);
      },
    );
    const store = { ...state.context.store, readClaims, writeClaims };
    return {
      ...state,
      context: { ...state.context, store },
      writeClaims,
      current: () => claims,
    };
  };

  it("refuses a build blocked by another agent's live claim", async () => {
    const { context, runTest, write } = await withClaims([claim("1", "other")]);
    const writes = write.mock.calls.length;
    const result = await submitBuildInWorkspace(context, {
      ...submit("1", "a.ts"),
      agent: "me",
    });
    expect(message(result)).toContain("claimed by other");
    expect(write.mock.calls.length).toBe(writes);
    expect(runTest).toHaveBeenCalled();
  });

  it("drops every claim on the node after a passing build", async () => {
    const { context, writeClaims, current } = await withClaims([
      claim("1", "me"),
      claim("1", "expired", -1000),
      claim("2", "other"),
    ]);
    accepted(
      await submitBuildInWorkspace(context, {
        ...submit("1", "a.ts"),
        agent: "me",
      }),
    );
    expect(writeClaims).toHaveBeenCalledTimes(1);
    expect(current().map((entry) => entry.node_id)).toEqual(["2"]);
  });

  it("keeps the claim when the build fails", async () => {
    const { context, runTest, writeClaims, current } = await withClaims([
      claim("1", "me"),
    ]);
    runTest.mockResolvedValueOnce(ok({ ...passRun, exit_code: 1 }));
    accepted(
      await submitBuildInWorkspace(context, {
        ...submit("1", "a.ts"),
        agent: "me",
      }),
    );
    expect(writeClaims).not.toHaveBeenCalled();
    expect(current()).toHaveLength(1);
  });

  it("ignores claims when the store has no claim methods", async () => {
    const { context } = await rootLeaf();
    accepted(await submitBuildInWorkspace(context, submit("1", "a.ts")));
  });

  describe("reuse", () => {
    const entryFile = { path: "v.ts", sha256: "b".repeat(64), loc: 5 };
    const entry = {
      entry_id: "e".repeat(64),
      invention: "inv",
      node_id: "1",
      title: "t",
      goal: "g",
      interface: "i",
      files: [entryFile],
      test_command: ["true"],
      workspace: "/other",
      published_at: "2026-01-01T00:00:00Z",
    };
    const reusing = async (id: string, sha: string) => {
      const state = setup();
      const readCatalog = vi.fn(async () => ok([entry]));
      Object.assign(state.context.store, { readCatalog });
      state.measure.mockImplementation(async (_ws, paths) =>
        ok(paths.map((path) => ({ path, sha256: sha, loc: 5 }))),
      );
      await startInWorkspace(state.context, {
        workspace: WS,
        name: "T",
        goal: "g",
      });
      accepted(await changeInWorkspace(state.context, scope, know("1")));
      const decision = buildable("1");
      accepted(
        await changeInWorkspace(state.context, scope, {
          ...decision,
          decision: {
            ...decision.decision,
            reuses: { catalog: "shared", entry_id: id },
          },
        }),
      );
      return state;
    };

    it("records reused_from when the files match the entry", async () => {
      const { context, ledgers } = await reusing(
        entry.entry_id,
        "b".repeat(64),
      );
      const result = await submitBuildInWorkspace(context, submit("1", "v.ts"));
      expect(result.ok && result.value.build?.reused_from).toBe(entry.entry_id);
      expect(ledgers.get(WS)?.nodes["1"]?.build?.reused_from).toBe(
        entry.entry_id,
      );
    });

    it("refuses drift with catalog_drift and runs no test", async () => {
      const { context, runTest } = await reusing(
        entry.entry_id,
        "c".repeat(64),
      );
      const result = await submitBuildInWorkspace(context, submit("1", "v.ts"));
      expect(message(result)).toContain("drifted");
      expect(runTest).not.toHaveBeenCalled();
    });

    it("refuses an unknown entry naming it", async () => {
      const unknown = "d".repeat(64);
      const { context } = await reusing(unknown, "b".repeat(64));
      const result = await submitBuildInWorkspace(context, submit("1", "v.ts"));
      expect(message(result)).toContain("drifted");
      expect(message(result)).toContain(unknown);
    });
  });
});

describe("submitBuildInWorkspace test resolution", () => {
  const resolving = async (config: object) => {
    const state = await rootLeaf(["v.ts"]);
    const context: InventionServiceContext = {
      ...state.context,
      store: { ...state.context.store, readConfig: async () => ok(config) },
      probe: {
        ...state.context.probe,
        listTests: async () => ok(["v.test.ts", "other.test.ts"]),
        imports: async () => ok(new Map([["other.test.ts", ["v.ts"]]])),
      },
    };
    return { ...state, context };
  };
  const bare = { ...submit("1", "v.ts"), test_command: undefined };

  it("fills test_files and test_command when the command is omitted", async () => {
    const { context, ledgers, runTest } = await resolving({
      test_runner: { command: ["runner"] },
    });
    const result = await submitBuildInWorkspace(context, bare as never);
    accepted(result);
    expect(runTest).toHaveBeenCalledWith(
      WS,
      ["runner", "other.test.ts", "v.test.ts"],
      1000,
      undefined,
    );
    expect(ledgers.get(WS)?.nodes["1"]?.build?.test_command).toEqual([
      "runner",
      "other.test.ts",
      "v.test.ts",
    ]);
  });

  it("refuses without a declared runner and runs no test", async () => {
    const { context, runTest } = await resolving({});
    const result = await submitBuildInWorkspace(context, bare as never);
    expect(message(result)).toContain("test_runner");
    expect(runTest).not.toHaveBeenCalled();
  });
});

describe("submitBuildInWorkspace mount", () => {
  const mountedLedger = (): InventionLedger => {
    const node = {
      node_id: "1",
      title: "m",
      goal: "g",
      knowledge: { what_it_is: "x", what_it_does: "y", sources },
      decision: buildable("1").decision,
      build: {
        build_id: 1,
        passed: true,
        attempts: 1,
        files: [{ path: "m.ts", sha256: "a".repeat(64), loc: 5 }],
        test_files: [],
        loc: 5,
        test_command: ["true"],
        exit_code: 0,
        duration_ms: 1,
        upstream_build_ids: [],
      },
    };
    return { ...startInvention("o", "g"), nodes: { "1": node } };
  };
  const mounting = async (digest: string) => {
    const state = setup();
    state.ledgers.set("/other", mountedLedger());
    await startInWorkspace(state.context, {
      workspace: WS,
      name: "T",
      goal: "g",
    });
    accepted(await changeInWorkspace(state.context, scope, know("1")));
    const decision = buildable("1");
    accepted(
      await changeInWorkspace(state.context, scope, {
        ...decision,
        decision: {
          ...decision.decision,
          mounts: { workspace: "/other", node_id: "1", digest },
        },
      }),
    );
    return state;
  };

  it("records mounted_from and still runs the node's tests", async () => {
    const { context, ledgers, runTest } = await mounting(
      subtreeDigest(mountedLedger(), "1") as string,
    );
    const result = await submitBuildInWorkspace(context, submit("1", "v.ts"));
    expect(result.ok && result.value.build?.mounted_from).toEqual({
      workspace: "/other",
      node_id: "1",
    });
    expect(ledgers.get(WS)?.nodes["1"]?.build?.mounted_from?.node_id).toBe("1");
    expect(runTest).toHaveBeenCalled();
  });

  it("refuses a stale pin with mount_drift and runs no test", async () => {
    const { context, runTest } = await mounting("c".repeat(64));
    const result = await submitBuildInWorkspace(context, submit("1", "v.ts"));
    expect(message(result)).toContain("recorded");
    expect(runTest).not.toHaveBeenCalled();
  });
});
