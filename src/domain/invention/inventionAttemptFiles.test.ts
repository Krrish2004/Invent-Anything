import { describe, expect, it } from "vitest";

import type { InventionLedger } from "./inventionLedger.js";
import {
  newFilesSince,
  ownedFiles,
  plannedWithBootFiles,
  scopeToPlanned,
  unownedCreated,
} from "./inventionAttemptFiles.js";

const file = (path: string) => ({ path, sha256: "a".repeat(64), loc: 1 });
const leaf = (files: string[], test_command?: string[]) => ({
  decision: {
    kind: "buildable",
    files,
    ...(test_command !== undefined && { test_command }),
  },
  build: null,
});
const ledgerOf = (nodes: Record<string, unknown>) =>
  ({ nodes }) as unknown as InventionLedger;
/** Leaf 1.1 planned a file under tests/; its sibling 1.2 planned only an arch source. */
const siblings = ledgerOf({
  "1.1": leaf(["src/f.c", "tests/test_f.c"]),
  "1.2": leaf(["./arch/y.c"]),
});
const commands = ledgerOf({
  "1": {
    decision: { kind: "split", test_command: ["make", "boot"] },
    build: null,
  },
  "1.1": {
    ...leaf(["src/z.c"], ["make", "boot", "TEST=z"]),
    build: {
      files: [file("arch/w.S")],
      test_files: [],
      test_command: ["make", "boot", "TEST=w2"],
    },
  },
  "1.2": { decision: null, build: null },
});
const ledger = {
  nodes: {
    "1": {
      decision: { kind: "buildable", files: ["./a.ts", "a.test.ts"] },
      build: null,
    },
    "2": {
      decision: { kind: "buildable", files: ["b.ts"] },
      build: { files: [file("c.ts")], test_files: [file("c.test.ts")] },
    },
    "3": { decision: { kind: "split" }, build: null },
  },
} as unknown as InventionLedger;

describe("newFilesSince", () => {
  it("returns the files that did not exist before, sorted and unique", () => {
    expect(
      newFilesSince(
        ["a.ts", "./b.ts"],
        ["b.ts", "z.py", "a.ts", "m.py", "z.py"],
      ),
    ).toEqual(["m.py", "z.py"]);
  });

  it("returns nothing when no file is new", () => {
    expect(newFilesSince(["a"], ["a"])).toEqual([]);
  });
});

describe("ownedFiles and unownedCreated", () => {
  it("counts decision files, build files and build test files as owned", () => {
    expect([...ownedFiles(ledger)].sort()).toEqual([
      "a.test.ts",
      "a.ts",
      "b.ts",
      "c.test.ts",
      "c.ts",
    ]);
  });

  it("leaves the failing leaf's own planned files out", () => {
    expect([...ownedFiles(ledger, "1")].sort()).toEqual([
      "b.ts",
      "c.test.ts",
      "c.ts",
    ]);
  });

  it("keeps only created files no node owns", () => {
    expect(
      unownedCreated(
        ["wc.py", "b.ts", "./c.ts", "test_wc.py"],
        ownedFiles(ledger),
      ),
    ).toEqual(["test_wc.py", "wc.py"]);
  });
});

describe("ownedFiles with kernel boot tests", () => {
  it("owns the boot test and side files a sibling's arch source implies", () => {
    const owned = ownedFiles(siblings, "1.1");
    expect([...owned].sort()).toEqual([
      "arch/y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
      "tests/boot_y.frame",
      "tests/boot_y.qemu",
    ]);
    const created = [
      "tests/boot_y.c",
      "tests/boot_y.expect",
      "tests/boot_y.frame",
      "tests/boot_y.shot.frame",
      "tests/boot_y.qemu",
      "tests/boot_y2.shot.frame",
      "tests/test_f.c",
      "tests/junk.c",
    ];
    expect(unownedCreated(created, owned)).toEqual([
      "tests/boot_y2.shot.frame",
      "tests/junk.c",
      "tests/test_f.c",
    ]);
  });

  it("leaves the failing leaf's implied boot files out with its planned files", () => {
    expect([...ownedFiles(siblings, "1.2")].sort()).toEqual([
      "src/f.c",
      "tests/test_f.c",
    ]);
  });

  it("owns repeat and sweep policies when listed by the leaf", () => {
    const policies = ["tests/boot_y.repeat", "tests/boot_y.sweep"];
    const explicit = ledgerOf({ "1": leaf(["arch/y.c", ...policies]) });
    expect(unownedCreated(policies, ownedFiles(siblings))).toEqual(policies);
    expect(unownedCreated(policies, ownedFiles(explicit))).toEqual([]);
  });

  it("owns the boot files of decision and build test commands", () => {
    expect([...ownedFiles(commands)].sort()).toEqual([
      "arch/w.S",
      "src/z.c",
      "tests/boot_kernel.expect",
      "tests/boot_kernel.frame",
      "tests/boot_kernel.qemu",
      "tests/boot_w.c",
      "tests/boot_w.expect",
      "tests/boot_w.frame",
      "tests/boot_w.qemu",
      "tests/boot_w2.c",
      "tests/boot_w2.expect",
      "tests/boot_w2.frame",
      "tests/boot_w2.qemu",
      "tests/boot_z.c",
      "tests/boot_z.expect",
      "tests/boot_z.frame",
      "tests/boot_z.qemu",
    ]);
  });

  it("keeps what a failing leaf's build recorded, not what its decision plans", () => {
    expect([...ownedFiles(commands, "1.1")].sort()).toEqual([
      "arch/w.S",
      "tests/boot_kernel.expect",
      "tests/boot_kernel.frame",
      "tests/boot_kernel.qemu",
      "tests/boot_w.c",
      "tests/boot_w.expect",
      "tests/boot_w.frame",
      "tests/boot_w.qemu",
      "tests/boot_w2.c",
      "tests/boot_w2.expect",
      "tests/boot_w2.frame",
      "tests/boot_w2.qemu",
    ]);
  });
});

describe("plannedWithBootFiles", () => {
  it("lists a leaf's planned files, then the boot files they imply", () => {
    expect(plannedWithBootFiles(siblings, "1.2")).toEqual([
      "arch/y.c",
      "tests/boot_y.c",
      "tests/boot_y.expect",
    ]);
    expect(plannedWithBootFiles(siblings, "1.1")).toEqual([
      "src/f.c",
      "tests/test_f.c",
    ]);
  });

  it("adds the files of the decision's boot command", () => {
    expect(plannedWithBootFiles(commands, "1.1")).toEqual([
      "src/z.c",
      "tests/boot_z.c",
      "tests/boot_z.expect",
    ]);
  });

  it("names each path once when the leaf lists its boot test itself", () => {
    const listed = ledgerOf({
      "1": leaf(["arch/x.c", "tests/boot_x.c", "./arch/x.c"]),
    });
    expect(plannedWithBootFiles(listed, "1")).toEqual([
      "arch/x.c",
      "tests/boot_x.c",
      "tests/boot_x.expect",
    ]);
  });

  it("is empty for a split, an undecided node and an unknown node", () => {
    expect(plannedWithBootFiles(commands, "1")).toEqual([]);
    expect(plannedWithBootFiles(commands, "1.2")).toEqual([]);
    expect(plannedWithBootFiles(commands, "1.3")).toEqual([]);
    expect(plannedWithBootFiles(commands, "constructor")).toEqual([]);
  });
});

describe("scopeToPlanned", () => {
  const own = ["src/a/x.ts", "./lib/y.ts"];

  it("claims exact paths, leaving unrelated writes in the same directory and below", () => {
    expect(
      scopeToPlanned(
        ["src/a/new.ts", "src/a/deep/n.ts", "lib/y.ts", "./src/a/x.ts"],
        {
          own,
          rivals: [],
        },
      ),
    ).toEqual({
      removable: ["lib/y.ts", "src/a/x.ts"],
      unattributed: ["src/a/deep/n.ts", "src/a/new.ts"],
    });
  });

  it("leaves out files another leaf in flight planned", () => {
    expect(
      scopeToPlanned(["src/a/x.ts", "lib/y.ts"], {
        own,
        rivals: ["./lib/y.ts"],
      }),
    ).toEqual({ removable: ["src/a/x.ts"], unattributed: [] });
  });

  it("does not treat the root as an exclusive claim", () => {
    expect(
      scopeToPlanned(["x.py", "pkg/y.py"], { own: ["a.ts"], rivals: [] }),
    ).toEqual({ removable: [], unattributed: ["pkg/y.py", "x.py"] });
  });

  it("matches whole directory names, not prefixes", () => {
    expect(
      scopeToPlanned(["src/ab/n.ts"], { own, rivals: [] }).unattributed,
    ).toEqual(["src/ab/n.ts"]);
  });

  it("lets an arch leaf remove its own unplanned boot test files", () => {
    const candidates = [
      "tests/boot_x.expect",
      "tests/boot_x.c",
      "tests/boot_x.qemu",
      "tests/boot_x.shot.frame",
      "tests/boot_y.c",
      "tests/boot_y.shot.frame",
      "arch/x_notes.h",
      "docs/stray.md",
    ];
    const plan = { own: ["./arch/x.c"], rivals: ["tests/boot_y.c"] };
    expect(scopeToPlanned(candidates, plan)).toEqual({
      removable: [
        "tests/boot_x.c",
        "tests/boot_x.expect",
        "tests/boot_x.qemu",
        "tests/boot_x.shot.frame",
      ],
      unattributed: ["arch/x_notes.h", "docs/stray.md"],
    });
  });

  it("claims implied boot files by path, not the whole tests folder", () => {
    const candidates = ["tests/boot_x.c", "tests/test_z.c", "tests/util.h"];
    const arch = { own: ["arch/x.c"], rivals: [] };
    expect(scopeToPlanned(candidates, arch)).toEqual({
      removable: ["tests/boot_x.c"],
      unattributed: ["tests/test_z.c", "tests/util.h"],
    });
    const kernel = { own: ["src/kmain.c"], rivals: [] };
    expect(
      scopeToPlanned(["tests/boot_kernel.expect", "tests/test_z.c"], kernel),
    ).toEqual({
      removable: ["tests/boot_kernel.expect"],
      unattributed: ["tests/test_z.c"],
    });
  });

  it("claims the boot files of the leaf's test command by path", () => {
    const candidates = [
      "tests/boot_x.c",
      "tests/boot_x.expect",
      "tests/boot_y.expect",
      "tests/test_z.c",
    ];
    const command = ["make", "boot", "TEST=x"];
    const plan = { own: ["src/x.c"], rivals: [], command };
    expect(scopeToPlanned(candidates, plan)).toEqual({
      removable: ["tests/boot_x.c", "tests/boot_x.expect"],
      unattributed: ["tests/boot_y.expect", "tests/test_z.c"],
    });
    const bare = { own: plan.own, rivals: [] };
    expect(scopeToPlanned(candidates, bare).removable).toEqual([]);
    const contested = { ...plan, rivals: ["tests/boot_x.c"] };
    expect(scopeToPlanned(candidates, contested).removable).toEqual([
      "tests/boot_x.expect",
    ]);
  });

  it("does not claim the folder of an explicitly planned boot test", () => {
    const plan = { own: ["arch/x.c", "tests/boot_x.c"], rivals: [] };
    expect(scopeToPlanned(["tests/test_z.c"], plan).unattributed).toEqual([
      "tests/test_z.c",
    ]);
  });

  it("claims no boot file for a leaf whose files imply none", () => {
    const plan = { own: ["src/x.c", "arch/kernel.c"], rivals: [] };
    expect(scopeToPlanned(["tests/boot_x.c"], plan).unattributed).toEqual([
      "tests/boot_x.c",
    ]);
  });
});
