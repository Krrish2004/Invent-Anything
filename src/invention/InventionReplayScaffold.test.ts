import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { C_MAKEFILE } from "./InventionCScaffold.js";
import { REPLAY_H } from "./InventionReplayScaffold.js";

/** A C compiler that answers, found with a variable program name so knip reads no literal. */
const cc = ["cc", "gcc"].find(
  (tool) => spawnSync(tool, ["--version"], { stdio: "ignore" }).status === 0,
);

/** The host-test flags of the C Makefile, as the arguments of one compile. */
const cflags = (/CFLAGS = (.+)/u.exec(C_MAKEFILE)?.[1] ?? "").split(" ");

describe("replay.h text", () => {
  it("is a header under the guard REPLAY_H", () => {
    expect(REPLAY_H.startsWith("#ifndef REPLAY_H\n#define REPLAY_H\n")).toBe(
      true,
    );
    expect(REPLAY_H.endsWith("#endif\n")).toBe(true);
  });

  it("gives the four functions of the helper, each static inline", () => {
    for (const signature of [
      "static inline void replay_open(",
      "static inline uint64_t replay_read(",
      "static inline void replay_write(",
      "static inline void replay_finish(",
    ])
      expect(REPLAY_H, signature).toContain(signature);
  });

  it("has no tab character and no line over 100 columns", () => {
    expect(REPLAY_H).not.toContain("\t");
    for (const line of REPLAY_H.split("\n"))
      expect(line.length, line).toBeLessThanOrEqual(100);
  });
});

/** The slice the compile tests replay: a mark, a write, a read with a note, a write with a mask. */
const SLICE =
  "MARK modeset start\n" +
  "W32 bar0+0x70008 0x80000000\n" +
  "R32 bar0+0x70008 -> 0xc0000000 # x12\n" +
  "W32 bar0+0x6014 0x1f & 0xff\n";

const OK_PROGRAM = `#include "replay.h"
int main(void) {
  struct replay r;
  replay_open(&r, "refs/traces/modeset.trace");
  replay_write(&r, "bar0", 0x70008, 32, 0x80000000);
  if (replay_read(&r, "bar0", 0x70008, 32) != 0xc0000000) return 3;
  replay_write(&r, "bar0", 0x6014, 32, 0x1f);
  replay_finish(&r);
  return 0;
}
`;

const WRONG_PROGRAM = `#include "replay.h"
int main(void) {
  struct replay r;
  replay_open(&r, "refs/traces/modeset.trace");
  replay_write(&r, "bar0", 0x70008, 32, 0x80000000);
  replay_write(&r, "bar0", 0x70008, 32, 0x80000001);
  return 0;
}
`;

const MASK_PROGRAM = `#include "replay.h"
int main(void) {
  struct replay r;
  replay_open(&r, "refs/traces/modeset.trace");
  replay_write(&r, "bar0", 0x70008, 32, 0x80000000);
  replay_read(&r, "bar0", 0x70008, 32);
  replay_write(&r, "bar0", 0x6014, 32, 0x11f);
  replay_finish(&r);
  return 0;
}
`;

const EARLY_PROGRAM = `#include "replay.h"
int main(void) {
  struct replay r;
  replay_open(&r, "refs/traces/modeset.trace");
  replay_write(&r, "bar0", 0x70008, 32, 0x80000000);
  replay_read(&r, "bar0", 0x70008, 32);
  replay_finish(&r);
  return 0;
}
`;

const BROKEN_PROGRAM = `#include "replay.h"
int main(void) {
  struct replay r;
  replay_open(&r, "refs/traces/broken.trace");
  replay_write(&r, "bar0", 0x0, 32, 0x1);
  return 0;
}
`;

/** A workspace with tests/replay.h and one slice under refs/traces. */
const workspace = async (sliceName: string, slice: string): Promise<string> => {
  const dir = await createTestTempDirectory("rea-replay-");
  await mkdir(join(dir, "tests"), { recursive: true });
  await mkdir(join(dir, "src"), { recursive: true });
  await mkdir(join(dir, "refs", "traces"), { recursive: true });
  await writeFile(join(dir, "tests", "replay.h"), REPLAY_H);
  await writeFile(join(dir, "refs", "traces", sliceName), slice);
  return dir;
};

/** Writes a C program into the workspace, builds it with the C flags and runs it. */
const buildAndRun = async (
  compiler: string,
  dir: string,
  name: string,
  source: string,
) => {
  await writeFile(join(dir, `${name}.c`), source);
  const built = spawnSync(compiler, [...cflags, `${name}.c`, "-o", name], {
    cwd: dir,
    encoding: "utf8",
  });
  expect(built.status, built.stderr).toBe(0);
  const bin = `./${name}`;
  return spawnSync(bin, [], { cwd: dir, encoding: "utf8" });
};

describe.skipIf(cc === undefined)(
  "replay.h under a C compiler (skipped without cc or gcc on PATH)",
  () => {
    const compiler = cc as string;

    it("runs the right sequence and exits 0", async () => {
      const dir = await workspace("modeset.trace", SLICE);
      const done = await buildAndRun(compiler, dir, "ok", OK_PROGRAM);
      expect(done.status, done.stderr).toBe(0);
    });

    it("stops at step 2 when the driver writes where the trace has a read", async () => {
      const dir = await workspace("modeset.trace", SLICE);
      const done = await buildAndRun(compiler, dir, "wrong", WRONG_PROGRAM);
      expect(done.status, done.stderr).toBe(1);
      expect(done.stderr).toContain("step 2");
    });

    it("lets a write differ only outside the mask", async () => {
      const dir = await workspace("modeset.trace", SLICE);
      const done = await buildAndRun(compiler, dir, "mask", MASK_PROGRAM);
      expect(done.status, done.stderr).toBe(0);
    });

    it("fails in replay_finish when the driver stops early", async () => {
      const dir = await workspace("modeset.trace", SLICE);
      const done = await buildAndRun(compiler, dir, "early", EARLY_PROGRAM);
      expect(done.status, done.stderr).toBe(1);
      expect(done.stderr).toContain("the driver stopped but the trace goes on");
    });

    it("exits 2 on a slice line that is not a trace line", async () => {
      const dir = await workspace("broken.trace", "W7 bar0+0x0 0x1\n");
      const done = await buildAndRun(compiler, dir, "broken", BROKEN_PROGRAM);
      expect(done.status, done.stderr).toBe(2);
      expect(done.stderr).toContain("not a trace line");
    });
  },
);
