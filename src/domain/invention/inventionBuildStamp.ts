/** Relative to `dist/`: the two entry modules `scripts/ia.mjs` loads, the MCP server's and the CLI's. */
export const BUILD_STAMP_FILES = [
  "server/createServer.js",
  "cli/inventionCommandFamily.js",
] as const;

/** One compiled file as the file system reports it: its size in bytes and its last write, in whole milliseconds since 1970. */
export interface BuildStampFile {
  readonly name: string;
  readonly size: number;
  readonly mtime_ms: number;
}

/** The build on disk at one moment: one entry for each of `BUILD_STAMP_FILES`, in that order. */
export interface BuildStamp {
  readonly files: readonly BuildStampFile[];
}

/** What a process is told while the compiled files are not all there. */
const BUILD_MISSING =
  "The compiled files of IA are missing or being rebuilt. Wait for the build to finish, then reconnect the ia MCP server (or start the command again) and repeat the call.";

/** True when both stamps hold the same names in the same order with the same sizes and times. */
export const sameBuildStamp = (left: BuildStamp, right: BuildStamp): boolean =>
  left.files.length === right.files.length &&
  left.files.every((file, index) => {
    const other = right.files[index];
    return (
      other !== undefined &&
      other.name === file.name &&
      other.size === file.size &&
      other.mtime_ms === file.mtime_ms
    );
  });

/** The time as ISO text; a time that is no date is called unknown, so that writing the sentence never throws. */
const isoTime = (at: Date): string =>
  Number.isNaN(at.getTime()) ? "an unknown time" : at.toISOString();

/** The latest write among the stamp's files; no date for a stamp without files. */
const newestWrite = (stamp: BuildStamp): Date =>
  new Date(Math.max(...stamp.files.map((file) => file.mtime_ms)));

/**
 * The sentence for a build on disk that is not the build this process loaded, else undefined.
 * `loaded` is the stamp the process took when it composed its service, `found` the stamp taken
 * now; null means the compiled files were not all there. A process without a loaded stamp runs
 * from source (as under vitest) and has no build to compare with, so it never has a skew. With
 * no stamp now, a build is running or the files were removed. With another stamp IA was
 * rebuilt, and the sentence names the newest write on disk and `startedAt`, when that write
 * stands after `startedAt`; otherwise (a restore that keeps old times, a clock step-back, or a
 * time that is no date) it stays order-neutral: it names both times and claims no order.
 */
export const buildSkew = (
  loaded: BuildStamp | null,
  found: BuildStamp | null,
  startedAt: Date,
): string | undefined => {
  if (loaded === null) return undefined;
  if (found === null) return BUILD_MISSING;
  if (sameBuildStamp(loaded, found)) return undefined;
  const rebuilt = newestWrite(found);
  const rebuiltMs = rebuilt.getTime();
  const startedMs = startedAt.getTime();
  if (
    Number.isNaN(rebuiltMs) ||
    Number.isNaN(startedMs) ||
    rebuiltMs <= startedMs
  ) {
    return `IA on disk is not the build this process loaded: its newest write is ${isoTime(rebuilt)} and this process started at ${isoTime(startedAt)}. Reconnect the ia MCP server (or start the command again), then repeat the call.`;
  }
  return `IA was rebuilt at ${isoTime(rebuilt)} after this process started at ${isoTime(startedAt)}. Reconnect the ia MCP server (or start the command again), then repeat the call: this process still runs the older build, and the commands it starts would run the newer one.`;
};
