import { watch as fsWatch, type FSWatcher } from "node:fs";
import { sep } from "node:path";

import type { InventionService } from "../application/invention/InventionService.js";

const IGNORED_SEGMENTS: ReadonlySet<string> = new Set([
  ".ia",
  "node_modules",
  "dist",
  ".git",
]);

/** True when a changed path lies under a directory the watcher must not react to. */
export const isIgnoredWatchPath = (path: string): boolean =>
  path.split(/[\\/]/u).some((segment) => IGNORED_SEGMENTS.has(segment)) ||
  path.startsWith(`..${sep}`);

/** What the watch loop needs from the outside world. */
export interface WatchLoopInput {
  readonly workspace: string;
  readonly debounceMs: number;
  readonly concurrency: number;
  readonly signal: AbortSignal;
  readonly service: Pick<InventionService, "reverify">;
  readonly write: (line: string) => void;
  readonly watch?: typeof fsWatch;
  readonly now?: () => Date;
}

const statusLine = (
  at: Date,
  value: {
    readonly rebuilt?: readonly { readonly passed: boolean }[] | undefined;
    readonly remaining?: readonly string[] | undefined;
    readonly phase: string;
  },
) =>
  JSON.stringify({
    at: at.toISOString(),
    rebuilt: value.rebuilt?.length ?? 0,
    passed: value.rebuilt?.filter((row) => row.passed).length ?? 0,
    remaining: value.remaining?.length ?? 0,
    phase: value.phase,
  });

/** Watch a workspace and print one status line per debounced reverify run, until the signal aborts. */
export const runWatchLoop = async (input: WatchLoopInput): Promise<void> => {
  const { workspace, signal, write } = input;
  const now = input.now ?? (() => new Date());
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> = Promise.resolve();
  let again = false;
  let busy = false;
  const run = async () => {
    busy = true;
    try {
      const result = await input.service.reverify(
        { workspace, concurrency: input.concurrency },
        signal,
      );
      write(
        result.ok
          ? statusLine(now(), result.value)
          : JSON.stringify({
              at: now().toISOString(),
              error: result.error.message,
            }),
      );
    } finally {
      busy = false;
    }
    if (again && !signal.aborted) {
      again = false;
      running = run();
    }
  };
  const schedule = () => {
    if (busy) {
      again = true;
      return;
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      running = run();
    }, input.debounceMs);
  };
  let watcher: FSWatcher | undefined;
  await new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    watcher = (input.watch ?? fsWatch)(
      workspace,
      { recursive: true },
      (_event, filename) => {
        if (filename !== null && !isIgnoredWatchPath(String(filename)))
          schedule();
      },
    );
    watcher.on("error", () => resolve());
    signal.addEventListener("abort", () => resolve(), { once: true });
    write(JSON.stringify({ watching: workspace }));
  });
  clearTimeout(timer);
  watcher?.close();
  await running;
};
