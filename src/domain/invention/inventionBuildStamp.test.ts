import { describe, expect, it } from "vitest";
import {
  BUILD_STAMP_FILES,
  buildSkew,
  sameBuildStamp,
  type BuildStamp,
  type BuildStampFile,
} from "./inventionBuildStamp.js";

const file = (name: string, size: number, written: string): BuildStampFile => ({
  name,
  size,
  mtime_ms: Date.parse(written),
});

const SERVER = file(
  "server/createServer.js",
  22_800,
  "2026-11-19T07:38:13.781Z",
);
const CLI = file(
  "cli/inventionCommandFamily.js",
  4_939_420,
  "2026-11-19T07:38:14.289Z",
);

/** The build a process loaded: the server bundle, then the CLI bundle half a second later. */
const LOADED: BuildStamp = { files: [SERVER, CLI] };

/** The same two files after a rebuild on 27 Nov; the CLI bundle is the newest write. */
const REBUILT: BuildStamp = {
  files: [
    file("server/createServer.js", 22_914, "2026-11-27T10:30:13.000Z"),
    file(
      "cli/inventionCommandFamily.js",
      4_951_002,
      "2026-11-27T10:30:15.250Z",
    ),
  ],
};

const STARTED = new Date("2026-11-27T08:00:00.000Z");

const MISSING =
  "The compiled files of IA are missing or being rebuilt. Wait for the build to finish, then reconnect the ia MCP server (or start the command again) and repeat the call.";

const REBUILT_AFTER_START =
  "IA was rebuilt at 2026-11-27T10:30:15.250Z after this process started at 2026-11-27T08:00:00.000Z. Reconnect the ia MCP server (or start the command again), then repeat the call: this process still runs the older build, and the commands it starts would run the newer one.";

describe("BUILD_STAMP_FILES", () => {
  it("names the server bundle, then the CLI bundle", () => {
    expect(BUILD_STAMP_FILES).toEqual([
      "server/createServer.js",
      "cli/inventionCommandFamily.js",
    ]);
  });
});

describe("sameBuildStamp", () => {
  it("is true for the same names, sizes and times in the same order", () => {
    const again: BuildStamp = { files: [{ ...SERVER }, { ...CLI }] };
    expect(sameBuildStamp(LOADED, again)).toBe(true);
    expect(sameBuildStamp(again, LOADED)).toBe(true);
    expect(sameBuildStamp(LOADED, LOADED)).toBe(true);
    expect(sameBuildStamp({ files: [] }, { files: [] })).toBe(true);
  });

  it("is false for another size", () => {
    const grown = { files: [SERVER, { ...CLI, size: CLI.size + 1 }] };
    expect(sameBuildStamp(LOADED, grown)).toBe(false);
    expect(sameBuildStamp(grown, LOADED)).toBe(false);
  });

  it("is false for another time, one millisecond apart", () => {
    const later = {
      files: [{ ...SERVER, mtime_ms: SERVER.mtime_ms + 1 }, CLI],
    };
    const earlier = {
      files: [SERVER, { ...CLI, mtime_ms: CLI.mtime_ms - 1 }],
    };
    expect(sameBuildStamp(LOADED, later)).toBe(false);
    expect(sameBuildStamp(LOADED, earlier)).toBe(false);
  });

  it("is false for another order", () => {
    expect(sameBuildStamp(LOADED, { files: [CLI, SERVER] })).toBe(false);
  });

  it("is false for another count", () => {
    const one = { files: [SERVER] };
    const three = { files: [SERVER, CLI, file("cli-runtime/x.js", 1, "2026")] };
    expect(sameBuildStamp(LOADED, one)).toBe(false);
    expect(sameBuildStamp(one, LOADED)).toBe(false);
    expect(sameBuildStamp(LOADED, three)).toBe(false);
    expect(sameBuildStamp(LOADED, { files: [] })).toBe(false);
  });

  it("is false for another name", () => {
    const renamed = { files: [SERVER, { ...CLI, name: "cli-runtime/c.js" }] };
    expect(sameBuildStamp(LOADED, renamed)).toBe(false);
  });
});

describe("buildSkew", () => {
  it("is undefined without a loaded stamp, whatever is on disk", () => {
    expect(buildSkew(null, null, STARTED)).toBeUndefined();
    expect(buildSkew(null, LOADED, STARTED)).toBeUndefined();
    expect(buildSkew(null, REBUILT, STARTED)).toBeUndefined();
  });

  it("is undefined while the build on disk is the one loaded", () => {
    const found: BuildStamp = { files: [{ ...SERVER }, { ...CLI }] };
    expect(buildSkew(LOADED, found, STARTED)).toBeUndefined();
    expect(buildSkew(LOADED, LOADED, STARTED)).toBeUndefined();
  });

  it("says the compiled files are missing or being rebuilt when there is no stamp now", () => {
    expect(buildSkew(LOADED, null, STARTED)).toBe(MISSING);
  });

  it("says when IA was rebuilt and when the process started", () => {
    expect(buildSkew(LOADED, REBUILT, STARTED)).toBe(REBUILT_AFTER_START);
  });

  it("names the newest write on disk, wherever it stands in the stamp", () => {
    const [server, cli] = REBUILT.files;
    if (server === undefined || cli === undefined)
      throw new Error("expected two files");
    const newestFirst: BuildStamp = {
      files: [
        { ...server, mtime_ms: cli.mtime_ms },
        { ...cli, mtime_ms: server.mtime_ms },
      ],
    };
    expect(buildSkew(LOADED, newestFirst, STARTED)).toBe(REBUILT_AFTER_START);
  });

  it("reports a file of another size whose time is not after the start, without claiming an order", () => {
    const resized = { files: [SERVER, { ...CLI, size: CLI.size + 7 }] };
    expect(buildSkew(LOADED, resized, STARTED)).toBe(
      "IA on disk is not the build this process loaded: its newest write is 2026-11-19T07:38:14.289Z and this process started at 2026-11-27T08:00:00.000Z. Reconnect the ia MCP server (or start the command again), then repeat the call.",
    );
  });

  it("claims no order when the newest write is at the start time itself", () => {
    const atStart: BuildStamp = {
      files: [
        SERVER,
        { ...CLI, size: CLI.size + 7, mtime_ms: STARTED.getTime() },
      ],
    };
    expect(buildSkew(LOADED, atStart, STARTED)).toContain(
      "IA on disk is not the build this process loaded: its newest write is 2026-11-27T08:00:00.000Z and this process started at 2026-11-27T08:00:00.000Z. Reconnect",
    );
  });

  it("never throws for a time that is no date", () => {
    const noDate = new Date(Number.NaN);
    expect(buildSkew(LOADED, REBUILT, noDate)).toContain(
      "IA on disk is not the build this process loaded: its newest write is 2026-11-27T10:30:15.250Z and this process started at an unknown time. Reconnect",
    );
    expect(buildSkew(LOADED, { files: [] }, STARTED)).toContain(
      "IA on disk is not the build this process loaded: its newest write is an unknown time and this process started at 2026-11-27T08:00:00.000Z. Reconnect",
    );
    const unreadable = { files: [SERVER, { ...CLI, mtime_ms: Number.NaN }] };
    expect(buildSkew(LOADED, unreadable, STARTED)).toContain(
      "IA on disk is not the build this process loaded: its newest write is an unknown time and",
    );
  });
});
