import { describe, expect, it } from "vitest";
import { KERNEL_MARKER } from "./inventionRunnerFiles.js";
import {
  DEVICES_MARKER,
  inferRunner,
  KERNEL64_MARKER,
} from "./inventionRunnerInference.js";

const cmd = (facts: Parameters<typeof inferRunner>[0]) =>
  inferRunner(facts).test_runner?.command;

describe("inferRunner", () => {
  it("prefers vitest over jest and scripts", () => {
    const result = inferRunner({
      packageJson: {
        devDependencies: { vitest: "1", jest: "1" },
        scripts: { test: "x" },
      },
      files: ["pyproject.toml"],
    });
    expect(result.test_runner?.command).toEqual(["npx", "vitest", "run"]);
    expect(result.reasons).toEqual([
      "package.json lists vitest in devDependencies",
    ]);
  });

  it("finds vitest in dependencies", () => {
    const result = inferRunner({
      packageJson: { dependencies: { vitest: "1" } },
      files: [],
    });
    expect(result.reasons[0]).toContain("in dependencies");
  });

  it("falls to jest, then scripts.test", () => {
    expect(
      cmd({ packageJson: { devDependencies: { jest: "1" } }, files: [] }),
    ).toEqual(["npx", "jest"]);
    expect(
      cmd({ packageJson: { scripts: { test: "mocha" } }, files: [] }),
    ).toEqual(["npm", "test", "--"]);
  });

  it("detects python, go and cargo markers in order", () => {
    for (const marker of ["pyproject.toml", "pytest.ini", "setup.cfg"])
      expect(cmd({ files: [marker, "go.mod"] })).toEqual([
        "python",
        "-m",
        "pytest",
      ]);
    expect(cmd({ files: ["go.mod", "Cargo.toml"] })).toEqual(["go", "test"]);
    expect(cmd({ files: ["Cargo.toml"] })).toEqual(["cargo", "test"]);
  });

  it("ignores malformed package.json shapes", () => {
    for (const packageJson of [
      null,
      "x",
      [1],
      { devDependencies: "vitest", scripts: 3 },
      { dependencies: ["vitest"], scripts: { test: "" } },
    ])
      expect(inferRunner({ packageJson, files: [] })).toEqual({
        reasons: ["no known test runner found"],
      });
  });

  it("does not trust inherited keys", () => {
    expect(
      cmd({ packageJson: { devDependencies: {} }, files: ["constructor"] }),
    ).toBeUndefined();
  });

  it("returns no runner when nothing is known", () => {
    expect(inferRunner({ files: ["README.md"] })).toEqual({
      reasons: ["no known test runner found"],
    });
  });

  it("names the device and the 64-bit kernel markers", () => {
    expect(DEVICES_MARKER).toBe("Makefile:devices");
    expect(KERNEL64_MARKER).toBe("Makefile:kernel64");
  });

  it("gives the 64-bit reason and the same command for a 64-bit kernel workspace", () => {
    const result = inferRunner({
      files: ["Makefile", KERNEL_MARKER, KERNEL64_MARKER],
    });
    expect(result.test_runner?.command).toEqual(["make", "test"]);
    expect(result.reasons[0]).toBe(
      "Makefile with a boot target found (64-bit kernel workspace)",
    );
  });

  it("keeps the 32-bit reason when only the kernel marker is there", () => {
    const result = inferRunner({ files: ["Makefile", KERNEL_MARKER] });
    expect(result.test_runner?.command).toEqual(["make", "test"]);
    expect(result.reasons[0]).toBe(
      "Makefile with a boot target found (kernel workspace)",
    );
  });
});
