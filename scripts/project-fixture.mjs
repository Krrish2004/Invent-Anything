// Generates a synthetic, relocatable handoff for exercising the installed project tools.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInventionService } from "../dist/composition/invention.js";
import { projectOperations } from "../dist/application/projectOperations.js";
const count = Number(process.argv[2] ?? 32);
if (!Number.isSafeInteger(count) || count < 1 || count > 2048)
  throw new Error("Use a requirement count between 1 and 2048.");
const workspace = await mkdtemp(join(tmpdir(), "ia-fixture-"));
const requirements = Array.from({ length: count }, (_, i) => ({
  id: "R-" + (i + 1),
  source: { location: "requirements.md", section: String(i + 1) },
  obligation: "Count " + (i + 1) + " ordered records",
  acceptance: "Return " + (i + 1) + " without changing the input order.",
  node_ids: ["1"],
}));
await writeFile(
  join(workspace, "requirements.md"),
  requirements
    .map((row) =>
      ["## " + row.source.section, row.obligation, row.acceptance].join("\n"),
    )
    .join("\n\n") + "\n",
);
const result = await createInventionService().start({
  workspace,
  name: "Counter",
  goal: "Count ordered records",
  architecture_first: true,
});
if (!result.ok) throw result.error;
async function run(name, input) {
  const operation = projectOperations.find((item) => item.name === name);
  return operation.run({ workspace, ...input }, new AbortController().signal);
}
await run("build_requirement_ledger", { requirements });
const destination = join(workspace, "project.json");
const exported = await run("export_project_bundle", {
  destination,
  apply: true,
});
const checked = await run("import_project_bundle", {
  source: destination,
  expected_sha256: exported.bundle_sha256,
  apply: false,
});
console.log(
  JSON.stringify({
    workspace,
    destination,
    count,
    bundle_sha256: checked.bundle_sha256,
  }),
);
