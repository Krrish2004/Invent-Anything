import { KERNEL_MARKER } from "./inventionRunnerFiles.js";

/** The pseudo-file the runner facts list for a kernel workspace whose Makefile reads the boot harness: a line starts with `REA_BOOT ?=`, so device boot tests can run through the harness. */
export const DEVICES_MARKER = "Makefile:devices";

/** The kernel Makefile lists the root driver sources as kernel library inputs. */
export const DRIVERS_MARKER = "Makefile:drivers";

/** The pseudo-file the runner facts list for a 64-bit kernel workspace: a line of its Makefile is exactly `KARCH = x86_64`. */
export const KERNEL64_MARKER = "Makefile:kernel64";

export type RunnerFacts = {
  readonly packageJson?: unknown;
  readonly files: readonly string[];
};

export type InferredRunner = {
  readonly test_runner?: { readonly command: string[] };
  readonly reasons: string[];
};

const PYTHON_MARKERS = ["pyproject.toml", "pytest.ini", "setup.cfg"];

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const listsPackage = (
  pkg: Record<string, unknown> | undefined,
  name: string,
): string | undefined => {
  for (const section of ["dependencies", "devDependencies"]) {
    const deps = asRecord(pkg?.[section]);
    if (deps !== undefined && Object.hasOwn(deps, name)) return section;
  }
  return undefined;
};

const hasTestScript = (pkg: Record<string, unknown> | undefined): boolean => {
  const test = asRecord(pkg?.["scripts"])?.["test"];
  return typeof test === "string" && test.trim() !== "";
};

const runner = (command: string[], reason: string): InferredRunner => ({
  test_runner: { command },
  reasons: [reason],
});

/** Infers a test runner from workspace facts, in the documented priority order. */
export const inferRunner = (facts: RunnerFacts): InferredRunner => {
  const pkg = asRecord(facts.packageJson);
  const vitest = listsPackage(pkg, "vitest");
  if (vitest !== undefined)
    return runner(
      ["npx", "vitest", "run"],
      `package.json lists vitest in ${vitest}`,
    );
  const jest = listsPackage(pkg, "jest");
  if (jest !== undefined)
    return runner(["npx", "jest"], `package.json lists jest in ${jest}`);
  if (hasTestScript(pkg))
    return runner(
      ["npm", "test", "--"],
      "package.json has a scripts.test entry",
    );
  const marker = PYTHON_MARKERS.find((name) => facts.files.includes(name));
  if (marker !== undefined)
    return runner(["python", "-m", "pytest"], `${marker} found`);
  if (facts.files.includes("go.mod"))
    return runner(["go", "test"], "go.mod found");
  if (facts.files.includes("Cargo.toml"))
    return runner(["cargo", "test"], "Cargo.toml found");
  if (facts.files.includes(KERNEL_MARKER))
    return runner(
      ["make", "test"],
      facts.files.includes(KERNEL64_MARKER)
        ? "Makefile with a boot target found (64-bit kernel workspace)"
        : "Makefile with a boot target found (kernel workspace)",
    );
  if (facts.files.includes("Makefile"))
    return runner(["make", "test"], "Makefile found");
  return { reasons: ["no known test runner found"] };
};
