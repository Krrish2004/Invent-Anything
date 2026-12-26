import { vi } from "vitest";
import type { InventionClaim } from "../../domain/invention/inventionClaims.js";
import type { InventionLedger } from "../../domain/invention/inventionLedger.js";
import type { InventionTestRun } from "../../domain/invention/inventionResults.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildWorkflow.js";
import {
  changeInWorkspace,
  type InventionServiceContext,
} from "./InventionLedgerCommits.js";
import {
  WorkspaceQueue,
  type InventionLedgerStore,
  type InventionWorkspaceConfig,
} from "./InventionServiceSupport.js";
import { startInWorkspace } from "./InventionStartCommit.js";

const WS = "/work/space";
export const scope = { operation: "test_operation", workspace: WS };
const sources = [{ basis: "observed" as const, reference: "r" }];
export const passRun: InventionTestRun = {
  exit_code: 0,
  duration_ms: 1,
  timed_out: false,
  output_tail: "",
};
export const know = (node_id: string) => ({
  kind: "record_knowledge" as const,
  node_id,
  knowledge: { what_it_is: "x", what_it_does: "y", sources },
});
export const buildable = (node_id: string, files: string[]) => ({
  kind: "decide" as const,
  node_id,
  decision: {
    kind: "buildable" as const,
    interface: "i",
    approach: "a",
    test_plan: "t",
    estimated_loc: 5,
    depends_on: [],
    files,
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
export const builderConfig = (over: Record<string, unknown> = {}) => ({
  test_runner: { command: ["vitest", "run"] },
  builder: {
    command: ["builder", "--brief"],
    concurrency: 1,
    timeout_ms: 1000,
    attempts: 2,
    ...over,
  },
});
export const request = (over: Record<string, unknown> = {}) =>
  ({ workspace: WS, apply: true, limit: 50, ...over }) as never;

export type Builder = (
  nodeId: string,
  call: number,
  files: Set<string>,
) => Promise<InventionTestRun>;
interface Options {
  architectureFirst?: boolean;
  /** Keep the builder logs in memory. */
  keepLogs?: boolean;
  /** Files in the workspace before dispatch starts. */
  files?: string[];
  config?: InventionWorkspaceConfig;
  tests?: string[];
  builder?: Builder;
  ports?: boolean;
  /** The spend each builder run leaves behind in its cost file. */
  cost?: {
    usd: number;
    runs: number;
    input_tokens: number;
    output_tokens: number;
  };
}

const nodeOf = (path: string): string => /\/([\d.]+)\.md$/u.exec(path)![1]!;

export const setup = async (options: Options = {}) => {
  const ledgers = new Map<string, InventionLedger>();
  const tests = new Set(options.tests ?? ["a.test.ts", "b.test.ts"]);
  let claims: InventionClaim[] = [];
  const briefs = new Map<string, string[]>();
  const calls = new Map<string, number>();
  const withPorts = options.ports !== false;
  const owed = new Set<string>();
  const workspaceFiles = new Set(options.files ?? []);
  const logs = new Map<string, string>();
  const store = {
    read: async (ws: string) => ok(ledgers.get(ws) ?? null),
    write: async (ws: string, ledger: InventionLedger) => {
      ledgers.set(ws, ledger);
      return ok(null);
    },
    readConfig: async () => ok(options.config ?? builderConfig()),
    ...(options.keepLogs === true && {
      writeBuildLog: async (
        _ws: string,
        log: { nodeId: string; attempt: number; text: string },
      ) => {
        const path = `/logs/${log.nodeId}/attempt-${log.attempt}.log`;
        logs.set(path, log.text);
        return ok(path);
      },
    }),
    takeRunCost: async (_ws: string, id: string) => {
      const due = owed.delete(id) && options.cost !== undefined;
      return ok(due ? (options.cost ?? null) : null);
    },
    ...(withPorts && {
      readClaims: async () => ok(claims),
      writeClaims: async (_ws: string, next: readonly InventionClaim[]) => {
        claims = [...next];
        return ok(null);
      },
      writeBrief: async (_ws: string, id: string, text: string) => {
        briefs.set(id, [...(briefs.get(id) ?? []), text]);
        return ok(`/briefs/${id}.md`);
      },
    }),
  } as unknown as InventionLedgerStore;
  const redCheck = vi.fn(async () => ok({ ...passRun, exit_code: 1 }));
  const runTest = vi.fn(async (_ws: string, command: readonly string[]) => {
    if (command[0] !== "builder") return ok(passRun);
    const id = nodeOf(command.at(-1)!);
    const call = (calls.get(id) ?? 0) + 1;
    calls.set(id, call);
    owed.add(id);
    const result = await (options.builder ?? (async () => passRun))(
      id,
      call,
      workspaceFiles,
    );
    if (result.exit_code === 0)
      for (const t of ["a", "b"]) tests.add(`${t}.test.ts`);
    return ok(result);
  });
  const probe = {
    measure: vi.fn(async (_ws: string, paths: readonly string[]) =>
      ok(paths.map((path) => ({ path, sha256: "a".repeat(64), loc: 5 }))),
    ),
    runTest,
    redCheck,
    listTests: async () => ok([...tests]),
    listFiles: async () => ok([...workspaceFiles].sort()),
    removeFiles: async (_ws: string, paths: readonly string[]) => {
      for (const path of paths) workspaceFiles.delete(path);
      return ok([...paths]);
    },
    imports: async () => ok(new Map<string, readonly string[]>()),
  } as unknown as InventionBuildProbe;
  const context: InventionServiceContext = {
    store,
    probe,
    queue: new WorkspaceQueue(),
  };
  const knowledge = (id: string) => {
    const command = know(id);
    return options.architectureFirst === true
      ? {
          ...command,
          knowledge: {
            ...command.knowledge,
            how_it_works: "A fixture mechanism supported by a source.",
            sources: [{ ...sources[0]!, evidence_id: `ev_${"a".repeat(64)}` }],
          },
        }
      : command;
  };
  await startInWorkspace(context, {
    workspace: WS,
    name: "T",
    goal: "g",
    ...(options.architectureFirst === true && { architecture_first: true }),
  });
  for (const command of [
    knowledge("1"),
    split,
    knowledge("1.1"),
    knowledge("1.2"),
  ])
    await changeInWorkspace(context, scope, command);
  await changeInWorkspace(context, scope, buildable("1.1", ["a.ts"]));
  await changeInWorkspace(context, scope, buildable("1.2", ["b.ts"]));
  return {
    context,
    probe,
    briefs,
    runTest,
    redCheck,
    claims: () => claims,
    tests,
    workspaceFiles,
    logs,
  };
};

export const builderCalls = (runTest: ReturnType<typeof vi.fn>) =>
  runTest.mock.calls.filter((call) => call[1][0] === "builder");
