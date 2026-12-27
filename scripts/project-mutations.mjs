// Run existing tests against isolated source copies. No edits to the working tree.
import {
  cp,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const scratch = await mkdtemp(join(tmpdir(), "ia-mutation-"));
const target = "src/application/projectOperations.test.ts";
const mutations = [
  ["ProjectStore", "actual !== expected", "false", "tracks unknowns"],
  [
    "ProjectNavigation",
    "after.value - before.value",
    "before.value - after.value",
    "tracks unknowns",
  ],
  [
    "ProjectBundles",
    "digestCanonicalValue(project) !== envelope.bundle_sha256",
    "false",
    "retains authenticated evidence",
  ],
];
async function check(expected) {
  const report = join(scratch, "report.json");
  await rm(report, { force: true });
  const run = spawnSync(
    process.execPath,
    [
      resolve("node_modules/vitest/vitest.mjs"),
      "run",
      target,
      "--reporter=json",
      "--outputFile",
      report,
    ],
    { cwd: scratch, encoding: "utf8", timeout: 90000 },
  );
  if (run.error) throw run.error;
  const summary = JSON.parse(await readFile(report, "utf8"));
  assert.equal(
    run.status,
    expected ? 1 : 0,
    run.stderr +
      run.stdout +
      JSON.stringify(summary.testResults).slice(0, 1400),
  );
  assert.ok(summary.numPassedTests > 0);
  const failed = summary.testResults.flatMap((s) =>
    s.assertionResults.filter((t) => t.status === "failed"),
  );
  assert.equal(failed.length, expected ? 1 : 0);
  if (expected) {
    assert.ok(failed[0].title.startsWith(expected));
    assert.match(
      failed[0].failureMessages.join("\n"),
      /expected .* to (match object|throw error including)|promise resolved .* instead of rejecting/,
    );
  }
}
try {
  for (const entry of [
    "src",
    "tests/fixtures",
    "tests/support",
    "scripts/lib",
    "package.json",
    "tsconfig.json",
    "vitest.config.ts",
  ])
    await cp(entry, join(scratch, entry), { recursive: true });
  await symlink(
    resolve("node_modules"),
    join(scratch, "node_modules"),
    "junction",
  );
  await check();
  for (const [name, original, replacement, title] of mutations) {
    const file = join(scratch, "src/application/project", name + ".ts");
    const source = await readFile(file, "utf8");
    assert.equal(
      source.split(original).length,
      2,
      "Mutation target changed in " + name,
    );
    await writeFile(file, source.replace(original, replacement));
    await check(title);
    console.log("Detected mutation in", name);
    await writeFile(file, source);
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
