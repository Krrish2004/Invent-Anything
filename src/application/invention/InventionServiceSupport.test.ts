import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import { startInventionInputSchema } from "../../domain/invention/inventionRequests.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import {
  WorkspaceQueue,
  exclusive,
  loadInventionLedger,
  parseInventionRequest,
  violationError,
  type InventionLedgerStore,
} from "./InventionServiceSupport.js";

const storeReturning = (stored: ReturnType<typeof startInvention> | null) =>
  ({
    read: async () => ok(stored),
    write: async () => ok(null),
  }) satisfies InventionLedgerStore;

const deferred = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};

describe("parseInventionRequest", () => {
  it("parses a valid request", () => {
    const input = { workspace: "/tmp/ws", name: "Thing", goal: "Do it" };
    const result = parseInventionRequest(
      startInventionInputSchema,
      input,
      "start_invention",
    );
    expect(result).toEqual(ok(input));
  });

  it("applies schema defaults", () => {
    const schema = z.strictObject({ flag: z.boolean().default(true) });
    expect(parseInventionRequest(schema, {}, "op")).toEqual(ok({ flag: true }));
  });

  it("returns an input error with issues for an invalid request", () => {
    const result = parseInventionRequest(
      startInventionInputSchema,
      { name: "Thing" },
      "start_invention",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeInstanceOf(AnalysisInputError);
    const issues = (result.error as AnalysisInputError).issues;
    expect(issues.length).toBeGreaterThan(0);
  });
});

describe("violationError", () => {
  it("carries the message and a node_id issue naming the rule", () => {
    const error = violationError("op", {
      rule: "unknown_node",
      node_id: "1.2",
      message: "Node 1.2 does not exist.",
    });
    expect(error).toBeInstanceOf(AnalysisInputError);
    expect(error.operation).toBe("op");
    expect(error.userMessage).toBe("Node 1.2 does not exist.");
    expect(error.conformsToInputContract).toBe(true);
    expect(error.issues).toEqual([
      {
        path: ["node_id"],
        reason: "invalid_value",
        observed: { rule: "unknown_node", node_id: "1.2" },
      },
    ]);
  });
});

describe("loadInventionLedger", () => {
  it("passes an existing ledger through", async () => {
    const ledger = startInvention("Thing", "Goal");
    expect(
      await loadInventionLedger(storeReturning(ledger), "/ws", "op"),
    ).toEqual(ok(ledger));
  });

  it("refuses a missing ledger with the start hint", async () => {
    const result = await loadInventionLedger(storeReturning(null), "/ws", "op");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeInstanceOf(AnalysisInputError);
    expect((result.error as AnalysisInputError).userMessage).toMatch(
      /no invention.*start_invention/s,
    );
  });

  it("propagates a store read failure", async () => {
    const failure = new AnalysisInputError("op");
    const store: InventionLedgerStore = {
      read: async () => err(failure),
      write: async () => ok(null),
    };
    expect(await loadInventionLedger(store, "/ws", "op")).toEqual(err(failure));
  });
});

describe("WorkspaceQueue", () => {
  it("never overlaps tasks of one workspace and keeps arrival order", async () => {
    const queue = new WorkspaceQueue();
    const events: string[] = [];
    const gate = deferred();
    const taskA = queue.run("/ws", async () => {
      events.push("start A");
      await gate.promise;
      events.push("end A");
      return "a";
    });
    const taskB = queue.run("/ws", async () => {
      events.push("start B");
      events.push("end B");
      return "b";
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(events).toEqual(["start A"]);
    gate.release();
    expect(await Promise.all([taskA, taskB])).toEqual(["a", "b"]);
    expect(events).toEqual(["start A", "end A", "start B", "end B"]);
  });

  it("lets different workspaces run concurrently", async () => {
    const queue = new WorkspaceQueue();
    const events: string[] = [];
    const gate = deferred();
    const taskA = queue.run("/one", async () => {
      events.push("start A");
      await gate.promise;
      events.push("end A");
    });
    await queue.run("/two", async () => {
      events.push("start B");
    });
    expect(events).toEqual(["start A", "start B"]);
    gate.release();
    await taskA;
  });

  it("runs the next task after a rejected one and still rejects the caller", async () => {
    const queue = new WorkspaceQueue();
    const failing = queue.run("/ws", async () => {
      throw new Error("boom");
    });
    const following = queue.run("/ws", async () => "after");
    await expect(failing).rejects.toThrow("boom");
    expect(await following).toBe("after");
  });

  it("accepts new work after the queue drained", async () => {
    const queue = new WorkspaceQueue();
    await queue.run("/ws", async () => 1);
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(await queue.run("/ws", async () => 2)).toBe(2);
  });
});

describe("exclusive", () => {
  const scope = { workspace: "/ws", operation: "op" };

  it("runs the task inside the queue when the store has no lock", async () => {
    const queue = new WorkspaceQueue();
    const store = storeReturning(null);
    const events: string[] = [];
    const first = exclusive(store, queue, scope, async () => {
      events.push("start A");
      await Promise.resolve();
      events.push("end A");
      return ok("a");
    });
    const second = exclusive(store, queue, scope, async () => {
      events.push("B");
      return ok("b");
    });
    expect(await first).toEqual(ok("a"));
    expect(await second).toEqual(ok("b"));
    expect(events).toEqual(["start A", "end A", "B"]);
  });

  it("calls lock with the workspace and operation, then runs the task", async () => {
    const calls: string[] = [];
    const store: InventionLedgerStore = {
      ...storeReturning(null),
      lock: async (workspace, operation, task) => {
        calls.push(`lock ${workspace} ${operation}`);
        const result = await task();
        calls.push("unlock");
        return result;
      },
    };
    const result = await exclusive(
      store,
      new WorkspaceQueue(),
      scope,
      async () => {
        calls.push("task");
        return ok(7);
      },
    );
    expect(result).toEqual(ok(7));
    expect(calls).toEqual(["lock /ws op", "task", "unlock"]);
  });

  it("never overlaps two calls on one workspace", async () => {
    const queue = new WorkspaceQueue();
    const store = storeReturning(null);
    const gate = deferred();
    const events: string[] = [];
    const first = exclusive(store, queue, scope, async () => {
      events.push("start 1");
      await gate.promise;
      events.push("end 1");
      return ok(1);
    });
    const second = exclusive(store, queue, scope, async () => {
      events.push("start 2");
      events.push("end 2");
      return ok(2);
    });
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(events).toEqual(["start 1"]);
    gate.release();
    expect(await first).toEqual(ok(1));
    expect(await second).toEqual(ok(2));
    expect(events).toEqual(["start 1", "end 1", "start 2", "end 2"]);
  });

  it("releases the queue after a failing task", async () => {
    const queue = new WorkspaceQueue();
    const store = storeReturning(null);
    const failure = new AnalysisInputError(
      "op",
      { userMessage: "no", conformsToInputContract: true },
      [{ path: ["x"], reason: "invalid_value" }],
    );
    const failed = await exclusive(store, queue, scope, async () =>
      err(failure),
    );
    expect(failed).toEqual(err(failure));
    expect(
      await exclusive(store, queue, scope, async () => ok("next")),
    ).toEqual(ok("next"));
  });
});
