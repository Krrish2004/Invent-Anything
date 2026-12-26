import { describe, expect, it, vi } from "vitest";
import type {
  InventionLedger,
  InventionNode,
} from "../../domain/invention/inventionLedger.js";
import { ok } from "../../domain/result.js";
import type { InventionBuildProbe } from "./InventionBuildChanges.js";
import { unownedFiles } from "./InventionUnownedFiles.js";

const node = (
  id: string,
  decision: unknown,
  build: unknown = null,
): InventionNode =>
  ({
    node_id: id,
    title: "t",
    goal: "g",
    knowledge: null,
    decision,
    build,
  }) as InventionNode;

const ledgerOf = (...nodes: InventionNode[]): InventionLedger => ({
  format: "rea.invention-ledger",
  version: 1,
  name: "n",
  revision: 1,
  nodes: Object.fromEntries(nodes.map((entry) => [entry.node_id, entry])),
});

const buildable = (files: string[], testCommand?: string[]) => ({
  kind: "buildable",
  files,
  ...(testCommand === undefined ? {} : { test_command: testCommand }),
});

const probeOf = (paths: readonly string[]) => {
  const scanSources = vi.fn(async () =>
    ok(paths.map((path) => ({ path, loc: 1 }))),
  );
  return {
    probe: { scanSources } as unknown as InventionBuildProbe,
    scanSources,
  };
};

const run = (probe: InventionBuildProbe, ledger: InventionLedger) =>
  unownedFiles(probe, "/ws", ledger, "op");

describe("unownedFiles test command paths", () => {
  it("does not own an option argument of a test command", async () => {
    const ledger = ledgerOf(node("1", buildable(["x.ts"], ["node", "-b.ts"])));
    const { probe } = probeOf(["x.ts", "-b.ts"]);
    expect(await run(probe, ledger)).toEqual(["-b.ts"]);
  });

  it("does not own an absolute path of a test command", async () => {
    const ledger = ledgerOf(
      node("1", buildable(["/w/y.ts"], ["node", "/w/abs.ts"])),
    );
    const { probe } = probeOf(["/w/y.ts", "/w/abs.ts"]);
    expect(await run(probe, ledger)).toEqual(["/w/abs.ts"]);
  });

  it("owns a relative file a buildable decision's test command names", async () => {
    const ledger = ledgerOf(
      node("1", buildable(["src/a.ts"], ["node", "scripts/run.mjs"])),
    );
    const { probe } = probeOf([
      "src/a.ts",
      "scripts/run.mjs",
      "scripts/other.mjs",
    ]);
    expect(await run(probe, ledger)).toEqual(["scripts/other.mjs"]);
  });

  it("owns a file the build's test command names", async () => {
    const build = {
      files: [{ path: "src/a.ts" }],
      test_files: [],
      test_command: ["node", "tools/check.mjs"],
    };
    const ledger = ledgerOf(node("1", null, build));
    const { probe } = probeOf(["src/a.ts", "tools/check.mjs", "tools/b.mjs"]);
    expect(await run(probe, ledger)).toEqual(["tools/b.mjs"]);
  });

  it("copes with a node that has no decision and a decision with no test command", async () => {
    const ledger = ledgerOf(
      node("1", null),
      node("1.1", { kind: "atomic_fact", statement: "s", sources: [] }),
      node("1.2", buildable(["src/a.ts"])),
    );
    const { probe } = probeOf(["src/a.ts", "src/b.ts"]);
    expect(await run(probe, ledger)).toEqual(["src/b.ts"]);
  });
});

describe("unownedFiles scanning", () => {
  it("reports nothing when there are owned files but no scan port", async () => {
    const ledger = ledgerOf(node("1", buildable(["src/a.ts"])));
    expect(await run({} as unknown as InventionBuildProbe, ledger)).toEqual([]);
  });

  it("does not scan when no file is owned", async () => {
    const { probe, scanSources } = probeOf(["src/b.ts"]);
    expect(await run(probe, ledgerOf(node("1", null)))).toEqual([]);
    expect(scanSources).not.toHaveBeenCalled();
  });

  it("scans and reports unowned sources when files are owned", async () => {
    const { probe, scanSources } = probeOf(["src/a.ts", "src/b.ts"]);
    const ledger = ledgerOf(node("1", buildable(["src/a.ts"])));
    expect(await run(probe, ledger)).toEqual(["src/b.ts"]);
    expect(scanSources).toHaveBeenCalledWith("/ws", "op");
  });
});

describe("unownedFiles test files", () => {
  it("reports an unowned test file next to an owned test and not an owned runner script", async () => {
    const ledger = ledgerOf(
      node("1", buildable(["src/a.ts", "test/a.test.ts"], ["node", "run.mjs"])),
    );
    const { probe } = probeOf([
      "src/a.ts",
      "test/a.test.ts",
      "test/stale.test.ts",
      "run.mjs",
    ]);
    expect(await run(probe, ledger)).toEqual(["test/stale.test.ts"]);
  });

  it("ignores test files in folders where no node owns a test", async () => {
    const ledger = ledgerOf(node("1", buildable(["src/a.ts"])));
    const { probe } = probeOf(["src/a.ts", "test/other.test.ts"]);
    expect(await run(probe, ledger)).toEqual([]);
  });

  it("leaves out the files the runner scaffold writes, such as the C tests/check.h", async () => {
    const ledger = ledgerOf(
      node("1", buildable(["src/pfa.c", "tests/test_pfa.c", "Makefile.inc"])),
    );
    const { probe } = probeOf([
      "src/pfa.c",
      "tests/test_pfa.c",
      "tests/check.h",
      "tests/helper.h",
      "Makefile",
      "Makefile.inc",
    ]);
    expect(await run(probe, ledger)).toEqual(["tests/helper.h"]);
  });
});

describe("unownedFiles kernel boot files", () => {
  it.each(["arch", "drivers"])(
    "owns a boot test through its %s source",
    async (folder) => {
      const source = `${folder}/serial.c`;
      const header = `${folder}/serial.h`;
      const ledger = ledgerOf(
        node("1.1", buildable([`./${source}`, header])),
        node("1.2", buildable(["src/fmt.c", "tests/test_fmt.c"])),
      );
      const { probe } = probeOf([
        source,
        header,
        "src/fmt.c",
        "tests/test_fmt.c",
        "tests/boot_serial.c",
        "tests/boot_serial.expect",
        "tests/boot_stray.c",
      ]);
      expect(await run(probe, ledger)).toEqual(["tests/boot_stray.c"]);
    },
  );

  it("owns the boot files a test command names and the real kernel's expect file", async () => {
    const built = {
      files: [{ path: "src/pit.c" }],
      test_files: [],
      test_command: ["make", "boot", "TEST=pit"],
    };
    const ledger = ledgerOf(
      node("1.1", buildable(["src/kmain.c"])),
      node("1.2", buildable(["src/irq.c"], ["make", "boot", "TEST=irq"])),
      node("1.3", null, built),
    );
    const { probe } = probeOf([
      "src/kmain.c",
      "src/irq.c",
      "src/pit.c",
      "tests/boot_irq.c",
      "tests/boot_irq.expect",
      "tests/boot_pit.c",
      "tests/boot_pit.expect",
      "tests/boot_kernel.expect",
      "tests/boot_other.c",
    ]);
    expect(await run(probe, ledger)).toEqual(["tests/boot_other.c"]);
  });

  it("reports a stray assembly file and leaves out the kernel scaffold's files", async () => {
    const ledger = ledgerOf(node("1", buildable(["arch/serial.c"])));
    const { probe } = probeOf([
      "arch/serial.c",
      "arch/foo.S",
      "arch/boot.S",
      "arch/io.h",
      "arch/qemu_exit.h",
      "Makefile",
      "tests/check.h",
    ]);
    expect(await run(probe, ledger)).toEqual(["arch/foo.S"]);
  });

  it("owns no boot file for a source outside arch/ or with the reserved name", async () => {
    const files = ["arch/kernel.c", "src/serial.c", "tests/test_a.c"];
    const ledger = ledgerOf(node("1", buildable(files)));
    const { probe } = probeOf([...files, "tests/boot_serial.c"]);
    expect(await run(probe, ledger)).toEqual(["tests/boot_serial.c"]);
  });
});
