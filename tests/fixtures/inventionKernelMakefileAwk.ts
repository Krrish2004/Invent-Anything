import { spawnSync } from "node:child_process";

/** A one-line make variable: its name, then `=`, `:=` or `?=`, then its value. */
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*) *[:?]?= ?(.*)$/u;

/**
 * The value of the one-line make variable `name`, as the Makefile text writes it (a dollar sign is
 * still doubled, and nothing is expanded). The first definition counts; a missing one throws.
 */
export const makeVariable = (makefile: string, name: string): string => {
  for (const line of makefile.split("\n")) {
    const found = ASSIGNMENT.exec(line);
    if (found?.[1] === name) return found[2] ?? "";
  }
  throw new Error(`the Makefile sets no variable ${name}`);
};

/**
 * The awk program that the make variable `name` holds: the text between the first and the last
 * single quote of its value, with every doubled dollar sign made single, as make hands it to sh.
 */
export const awkProgram = (makefile: string, name: string): string => {
  const value = makeVariable(makefile, name);
  const start = value.indexOf("'");
  const end = value.lastIndexOf("'");
  if (start < 0 || end <= start)
    throw new Error(`the make variable ${name} holds no quoted awk program`);
  return value.slice(start + 1, end).replaceAll("$$", () => "$");
};

/** The program name is kept in a variable: knip then asks for no ignoreBinaries entry. */
const AWK = "awk";

/** True when awk is on PATH and runs a program (mawk has no --version to ask for). */
export const haveAwk =
  spawnSync(AWK, ["BEGIN { exit 0 }"], { stdio: "ignore" }).status === 0;

/**
 * Run an awk program over files with LC_ALL=C, as the Makefile does. Each entry of `variables` is
 * passed with -v before the program. The exit status, stdout and stderr come back as text.
 */
export const runAwk = (
  program: string,
  files: readonly string[],
  variables: Readonly<Record<string, string>> = {},
): { status: number | null; stdout: string; stderr: string } => {
  const assignments = Object.entries(variables).flatMap(([name, value]) => [
    "-v",
    `${name}=${value}`,
  ]);
  const run = spawnSync(AWK, [...assignments, program, ...files], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
};
