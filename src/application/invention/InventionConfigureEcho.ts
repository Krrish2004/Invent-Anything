import type { InventionWorkspaceConfig } from "./InventionServiceSupport.js";

type Builder = NonNullable<InventionWorkspaceConfig["builder"]>;
type Planner = NonNullable<InventionWorkspaceConfig["planner"]>;

type Copied<T> = {
  -readonly [K in keyof T]?: T[K] extends readonly (infer U)[] | undefined
    ? U[]
    : T[K];
};

/** The entries of `source` for `keys` that are set, copied (a command array is cloned). */
const picked = <T extends object>(
  source: T,
  keys: readonly (keyof T)[],
): Copied<T> =>
  Object.fromEntries(
    keys
      .filter((key) => source[key] !== undefined)
      .map((key) => {
        const value = source[key];
        return [key, Array.isArray(value) ? [...value] : value];
      }),
  ) as Copied<T>;

/** The builder as the configure result echoes it. */
export const echoBuilder = (builder: Builder) => ({
  concurrency: builder.concurrency,
  timeout_ms: builder.timeout_ms,
  attempts: builder.attempts,
  ...picked(builder, [
    "command",
    "preset",
    "model",
    "small_model",
    "small_loc",
    "max_run_usd",
  ]),
});

/** The planner as the configure result echoes it. */
export const echoPlanner = (planner: Planner) => ({
  timeout_ms: planner.timeout_ms,
  attempts: planner.attempts,
  ...picked(planner, [
    "command",
    "preset",
    "model",
    "small_model",
    "small_depth",
    "max_run_usd",
    "concurrency",
    "panel",
  ]),
});
