// REA has its own dependency versions and build tools. Keep npm in that package.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const directory = fileURLToPath(new URL("../research/", import.meta.url));
const exists = (file) => existsSync(join(directory, file));
const npm = process.env.npm_execpath;
function run(args) {
  if (!npm) throw new Error("Run through npm to select the active npm CLI.");
  const env = { ...process.env, HUSKY: "0" };
  delete env.npm_config_global;
  delete env.npm_config_prefix;
  delete env.npm_config_allow_scripts;
  execFileSync(process.execPath, [npm, ...args], {
    cwd: directory,
    env,
    stdio: "inherit",
  });
}

const install = ["ci", "--no-audit", "--no-fund"];
if (exists("src/main.ts")) {
  if (process.argv[2] === "build") {
    if (!exists("node_modules/.package-lock.json"))
      run([...install, "--include=dev"]);
    run(["run", "build:cached"]);
    // npm omits package-lock.json from published files.
    await copyFile(
      join(directory, "package-lock.json"),
      join(directory, "dist/ia-dependencies.json"),
    );
  }
} else if (exists("dist/ia-dependencies.json")) {
  if (process.argv[2] === "install") {
    await copyFile(
      join(directory, "dist/ia-dependencies.json"),
      join(directory, "package-lock.json"),
    );
    run([...install, "--omit=dev", "--ignore-scripts"]);
  }
} else if (
  !exists("../../.ia-release") ||
  !exists("../../rea/scripts/rea.mjs")
) {
  throw new Error(
    "IA research sources or packaged runtime missing. Restore the complete IA distribution.",
  );
}
