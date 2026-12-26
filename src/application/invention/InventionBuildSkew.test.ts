import { describe, expect, it, vi } from "vitest";

import { AnalysisInputError } from "../../domain/analysisErrorCore.js";
import type { BuildStamp } from "../../domain/invention/inventionBuildStamp.js";
import { projectInvention } from "../../domain/invention/inventionProjection.js";
import { startInvention } from "../../domain/invention/inventionUnderstanding.js";
import { err, ok } from "../../domain/result.js";
import {
  buildSkewPort,
  buildSkewStops,
  whenBuildMatches,
  type InventionBuildSkewPorts,
} from "./InventionBuildSkew.js";

const RESULT = projectInvention(startInvention("Thing", "goal"));

/** The build the process loaded: the server bundle, then the CLI bundle. */
const LOADED: BuildStamp = {
  files: [
    {
      name: "server/createServer.js",
      size: 22_800,
      mtime_ms: 1_700_000_000_000,
    },
    {
      name: "cli/inventionCommandFamily.js",
      size: 4_900_000,
      mtime_ms: 1_700_000_000_500,
    },
  ],
};

/** The same two files after a rebuild: another size and a time 100 s later. */
const REBUILT: BuildStamp = {
  files: [
    {
      name: "server/createServer.js",
      size: 22_914,
      mtime_ms: 1_700_000_100_000,
    },
    {
      name: "cli/inventionCommandFamily.js",
      size: 4_951_002,
      mtime_ms: 1_700_000_100_500,
    },
  ],
};

/** Started after the loaded build's write, before the rebuild's newest. */
const STARTED = new Date("2023-11-14T22:14:00.000Z");

/** What the port says when the build on disk is another build. */
const REBUILT_SENTENCE = `IA was rebuilt at ${new Date(
  1_700_000_100_500,
).toISOString()} after this process started at ${STARTED.toISOString()}. Reconnect the ia MCP server (or start the command again), then repeat the call: this process still runs the older build, and the commands it starts would run the newer one.`;

/** The sentence the port says while the compiled files are not all there. */
const MISSING =
  "The compiled files of IA are missing or being rebuilt. Wait for the build to finish, then reconnect the ia MCP server (or start the command again) and repeat the call.";

describe("buildSkewPort", () => {
  it("says nothing when the build on disk is the one loaded", () => {
    const port = buildSkewPort(LOADED, () => LOADED, STARTED);
    expect(port()).toBeUndefined();
  });

  it("says nothing without a loaded stamp, a run from source", () => {
    const port = buildSkewPort(null, () => REBUILT, STARTED);
    expect(port()).toBeUndefined();
    expect(buildSkewPort(null, () => null, STARTED)()).toBeUndefined();
  });

  it("names the rebuild with the newest write on disk and the start time", () => {
    const port = buildSkewPort(LOADED, () => REBUILT, STARTED);
    expect(port()).toBe(REBUILT_SENTENCE);
  });

  it("says the files are missing when the read gives no stamp", () => {
    const port = buildSkewPort(LOADED, () => null, STARTED);
    expect(port()).toBe(MISSING);
  });

  it("counts a read that throws as no stamp on disk", () => {
    const port = buildSkewPort(
      LOADED,
      () => {
        throw new Error("dist was wiped");
      },
      STARTED,
    );
    expect(port()).toBe(MISSING);
  });
});

describe("whenBuildMatches", () => {
  const applying = { operation: "dispatch_invention", starts: true } as const;

  it("runs the call as asked without the port or without a skew", async () => {
    const run = vi.fn(async () => ok(RESULT));
    expect(await whenBuildMatches({}, applying, run)).toStrictEqual(ok(RESULT));
    const ports: InventionBuildSkewPorts = { buildSkew: () => undefined };
    expect(await whenBuildMatches(ports, applying, run)).toStrictEqual(
      ok(RESULT),
    );
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("refuses an applying call under a skew before it runs", async () => {
    const run = vi.fn(async () => ok(RESULT));
    const ports: InventionBuildSkewPorts = {
      buildSkew: () => REBUILT_SENTENCE,
    };
    const refused = await whenBuildMatches(ports, applying, run);
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.error).toBeInstanceOf(AnalysisInputError);
    const error = refused.error as AnalysisInputError;
    expect(error.operation).toBe("dispatch_invention");
    expect(error.userMessage).toBe(REBUILT_SENTENCE);
    expect(error.remediationAction).toBe(
      "Reconnect the ia MCP server or start the command again, then repeat the same call.",
    );
    expect(error.conformsToInputContract).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it("runs a preview under a skew and adds the sentence after the result's own limitations", async () => {
    const own = { ...RESULT, limitations: ["Node 1.2's rebuild failed."] };
    const run = vi.fn(async () => ok(own));
    const preview = {
      operation: "dispatch_invention",
      starts: false,
    } as const;
    const result = await whenBuildMatches(
      { buildSkew: () => REBUILT_SENTENCE },
      preview,
      run,
    );
    if (!result.ok) throw result.error;
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.value.limitations).toEqual([
      "Node 1.2's rebuild failed.",
      REBUILT_SENTENCE,
    ]);
    expect(result.value.revision).toBe(RESULT.revision);
    expect(own.limitations).toHaveLength(1);
  });

  it("returns a failed call as it is under a skewed preview", async () => {
    const failed = err(new AnalysisInputError("invent"));
    const preview = { operation: "invent", starts: false } as const;
    const ports: InventionBuildSkewPorts = { buildSkew: () => MISSING };
    expect(await whenBuildMatches(ports, preview, async () => failed)).toBe(
      failed,
    );
  });
});

describe("buildSkewStops", () => {
  it("is false and leaves the tally alone without the port or without a skew", () => {
    const tally: { notStarted?: string[] } = {};
    expect(buildSkewStops({}, tally)).toBe(false);
    expect(buildSkewStops({ buildSkew: () => undefined }, tally)).toBe(false);
    expect(tally).toStrictEqual({});
  });

  it("is true under a skew and adds the sentence after the lines already there", () => {
    const earlier = "Node 1: the planner could not start (x), so IA stopped.";
    const tally: { notStarted?: string[] } = { notStarted: [earlier] };
    expect(buildSkewStops({ buildSkew: () => MISSING }, tally)).toBe(true);
    expect(tally.notStarted).toEqual([earlier, MISSING]);
    const fresh: { notStarted?: string[] } = {};
    expect(buildSkewStops({ buildSkew: () => MISSING }, fresh)).toBe(true);
    expect(fresh.notStarted).toHaveLength(1);
  });
});
