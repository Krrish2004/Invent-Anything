import { describe, expect, it } from "vitest";
import { splitPlanned } from "./InventionDispatchSupport.js";

describe("splitPlanned", () => {
  it("puts a planned boot test and its expect file with the tests", () => {
    const planned = [
      "arch/serial.c",
      "tests/boot_serial.expect",
      "tests/boot_serial.qemu",
      "arch/serial.h",
      "tests/boot_serial.c",
      "tests/boot_serial.repeat",
    ];
    expect(splitPlanned(planned)).toEqual({
      sources: ["arch/serial.c", "arch/serial.h"],
      tests: [
        "tests/boot_serial.expect",
        "tests/boot_serial.qemu",
        "tests/boot_serial.c",
        "tests/boot_serial.repeat",
      ],
    });
  });

  it("puts the planned expect file of the real kernel with the tests", () => {
    const planned = ["src/kmain.c", "tests/boot_kernel.expect"];
    expect(splitPlanned(planned)).toEqual({
      sources: ["src/kmain.c"],
      tests: ["tests/boot_kernel.expect"],
    });
  });

  it("merges the resolved boot files with the planned ones, each once", () => {
    const resolved = ["tests/boot_serial.c", "tests/boot_serial.expect"];
    const planned = ["arch/serial.c", "tests/boot_serial.expect"];
    expect(splitPlanned(planned, resolved)).toEqual({
      sources: ["arch/serial.c"],
      tests: ["tests/boot_serial.expect", "tests/boot_serial.c"],
    });
    expect(splitPlanned(["arch/serial.c"], resolved)).toEqual({
      sources: ["arch/serial.c"],
      tests: resolved,
    });
  });

  it("splits a plan without an expect file as before", () => {
    const planned = ["src/a.ts", "src/a.test.ts", "tests/helper.ts"];
    expect(splitPlanned(planned, ["tests/b.test.ts"])).toEqual({
      sources: ["src/a.ts", "tests/helper.ts"],
      tests: ["src/a.test.ts", "tests/b.test.ts"],
    });
    expect(splitPlanned(["src/a.ts"])).toEqual({
      sources: ["src/a.ts"],
      tests: [],
    });
  });

  it("keeps an expect file outside the workspace's tests folder a source", () => {
    const planned = ["pkg/tests/boot_x.expect", "tests/golden.expect"];
    expect(splitPlanned(planned)).toEqual({ sources: planned, tests: [] });
  });

  it("keeps corpus and golden files with a source leaf's tests, once each", () => {
    const data = ["corpus/input.txt", "tests/golden/expected.txt"];
    expect(
      splitPlanned(
        ["src/a.ts", "src/a.test.ts", ...data],
        ["src/a.test.ts", data[0]!],
      ),
    ).toEqual({
      sources: ["src/a.ts"],
      tests: ["src/a.test.ts", ...data],
    });
  });

  it("keeps data as source on a leaf that otherwise plans only tests", () => {
    expect(splitPlanned(["test/a.test.ts", "corpus/input.txt"])).toEqual({
      sources: ["corpus/input.txt"],
      tests: ["test/a.test.ts"],
    });
  });
});
