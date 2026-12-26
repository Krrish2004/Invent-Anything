import { statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sameBuildStamp } from "../domain/invention/inventionBuildStamp.js";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import {
  readBuildStamp,
  readBuildStampAt,
} from "./InventionBuildStampProbe.js";

/** A folder holding both stamp files, the CLI bundle's bytes as given. */
const withBundles = async (cli: string): Promise<string> => {
  const dir = await createTestTempDirectory("rea-build-stamp-");
  await mkdir(join(dir, "server"));
  await mkdir(join(dir, "cli"));
  await writeFile(join(dir, "server", "createServer.js"), "server bundle");
  await writeFile(join(dir, "cli", "inventionCommandFamily.js"), cli);
  return dir;
};

describe("readBuildStampAt", () => {
  it("gives the size and time of both files, in the order of BUILD_STAMP_FILES", async () => {
    const dir = await withBundles("cli bundle");
    const server = statSync(join(dir, "server", "createServer.js"));
    const cli = statSync(join(dir, "cli", "inventionCommandFamily.js"));
    expect(readBuildStampAt(dir)).toEqual({
      files: [
        {
          name: "server/createServer.js",
          size: server.size,
          mtime_ms: Math.floor(server.mtimeMs),
        },
        {
          name: "cli/inventionCommandFamily.js",
          size: cli.size,
          mtime_ms: Math.floor(cli.mtimeMs),
        },
      ],
    });
  });

  it("differs by sameBuildStamp after one file is written again with other bytes", async () => {
    const dir = await withBundles("first bytes");
    const before = readBuildStampAt(dir);
    await writeFile(
      join(dir, "cli", "inventionCommandFamily.js"),
      "other bytes here",
    );
    const after = readBuildStampAt(dir);
    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(sameBuildStamp(before!, after!)).toBe(false);
    expect(sameBuildStamp(before!, before!)).toBe(true);
  });

  it("gives null for a missing file and for a directory in its place", async () => {
    const partial = await createTestTempDirectory("rea-build-stamp-");
    await mkdir(join(partial, "cli"));
    await writeFile(join(partial, "cli", "inventionCommandFamily.js"), "cli");
    expect(readBuildStampAt(partial)).toBeNull();
    const replaced = await createTestTempDirectory("rea-build-stamp-");
    await mkdir(join(replaced, "server", "createServer.js"), {
      recursive: true,
    });
    expect(readBuildStampAt(replaced)).toBeNull();
  });

  it("gives null, without throwing, for a root that is not there", async () => {
    const dir = await createTestTempDirectory("rea-build-stamp-");
    expect(readBuildStampAt(join(dir, "absent"))).toBeNull();
    expect(readBuildStampAt("")).toBeNull();
  });
});

describe("readBuildStamp", () => {
  it("is null in a run from source, where the compiled files do not exist", () => {
    expect(readBuildStamp()).toBeNull();
  });
});
