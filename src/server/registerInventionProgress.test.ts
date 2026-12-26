import { expect, it, vi } from "vitest";
import type { InventionService } from "../application/invention/InventionService.js";
import type { InventionProgressEvent } from "../domain/invention/inventionProgressEvents.js";
import { ok } from "../domain/result.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import { registerInventionTools } from "./registerInventionTools.js";

type Handler = (input: unknown, context: unknown) => Promise<unknown>;

const setup = () => {
  const handlers = new Map<string, Handler>();
  const server = {
    registerTool: (name: string, _options: unknown, handler: Handler) =>
      handlers.set(name, handler),
    delivery: { toCallToolResult: (result: unknown) => result },
  } as unknown as EvidenceMcpServer;
  const event: InventionProgressEvent = {
    at: "now",
    operation: "adopt_invention",
    event: "built",
    node_id: "1.2",
    done: 2,
    total: 5,
  };
  const scoped = {
    adopt: async () => {
      progress?.(event);
      return ok({});
    },
  };
  let progress: ((event: InventionProgressEvent) => void) | undefined;
  const service = {
    adopt: async () => ok({}),
    start: async () => ok({}),
    withProgress: (callback: (event: InventionProgressEvent) => void) => {
      progress = callback;
      return scoped;
    },
  } as unknown as InventionService;
  registerInventionTools(server, service);
  const call = (name: string, meta: unknown, notify: unknown) =>
    handlers.get(name)!(
      {},
      { mcpReq: { _meta: meta, notify, signal: new AbortController().signal } },
    );
  return { call };
};

it("sends notifications/progress for each event when a progress token is given", async () => {
  const notify = vi.fn().mockResolvedValue(undefined);
  await setup().call("adopt_invention", { progressToken: "t1" }, notify);
  expect(notify).toHaveBeenCalledExactlyOnceWith({
    method: "notifications/progress",
    params: {
      progressToken: "t1",
      progress: 2,
      total: 5,
      message: "built 1.2",
    },
  });
});

it("sends nothing without a progress token", async () => {
  const notify = vi.fn();
  await setup().call("adopt_invention", undefined, notify);
  expect(notify).not.toHaveBeenCalled();
});

it("does not scope short tools to progress", async () => {
  const notify = vi.fn();
  await setup().call("start_invention", { progressToken: "t" }, notify);
  expect(notify).not.toHaveBeenCalled();
});

it("survives a failing notification", async () => {
  const notify = vi.fn().mockRejectedValue(new Error("closed"));
  await expect(
    setup().call("adopt_invention", { progressToken: "t" }, notify),
  ).resolves.toBeDefined();
});
