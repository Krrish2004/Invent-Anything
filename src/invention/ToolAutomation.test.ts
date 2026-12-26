import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createTestTempDirectory } from "../../tests/fixtures/temporaryDirectory.js";
import { createInventionService } from "../composition/invention.js";
import { writeInventionEvidenceBundle } from "../composition/inventionEvidence.js";
import { createEvidence } from "../domain/evidence.js";
import { toolCreatorInputSchema } from "../domain/invention/toolCreator.js";
import { ToolCreator } from "./ToolCreator.js";
import { ToolRegistry } from "./ToolRegistry.js";

async function setup() {
  const workspace = await createTestTempDirectory("ia-automation-");
  const service = createInventionService();
  const registry = new ToolRegistry(join(workspace, "registry"));
  const creator = new ToolCreator(service, registry);
  const sources = [{ basis: "observed", reference: "Test spec" }];
  await service.start({
    workspace,
    name: "Example",
    goal: "Check data",
    architecture_first: true,
  });
  await service.recordKnowledge({
    workspace,
    node_id: "1",
    what_it_is: "Text",
    what_it_does: "Record input",
    sources,
  });
  await service.decide({
    workspace,
    node_id: "1",
    decision: { kind: "atomic_fact", statement: "Text exists", sources },
  });
  const path = join(workspace, "ref.mjs");
  const source = "console.log(1)";
  await writeFile(path, source);
  const agent = join(workspace, "agent.mjs");
  const evidence = createEvidence(
    undefined,
    { id: "fixture", name: "fixture", version: null },
    {
      operation: "inspect_artifact",
      parameters: {},
      result: { mechanism: "constant" },
      confidence: "observed",
    },
  );
  const evidence_bundle = join(workspace, "bundle.json");
  const written = await writeInventionEvidenceBundle(
    evidence_bundle,
    [evidence],
    "fixture",
  );
  if (!written.ok) throw written.error;
  const research = {
    kind: "bundle",
    evidence_bundle,
    evidence_id: evidence.evidence_id,
  };
  const reference = {
    id: "ref",
    language: "javascript",
    path,
    inputs: ["example"],
    sha256: createHash("sha256").update(source).digest("hex"),
    research,
  };
  const automation = {
    workspace,
    agent: { command: [process.execPath, agent] },
    references: [reference],
    attempts: 1,
    repeats: 1,
  };
  const run = (options: object = {}, apply = true) =>
    creator.execute(
      toolCreatorInputSchema.parse({
        action: "automate",
        apply,
        automation: { ...automation, ...options },
      }),
    );
  const approve = {
    trust_generated_code: true,
    references: [
      {
        ...reference,
        research: {
          ...research,
          relationship: "Analogue for a constant output.",
        },
      },
    ],
  };
  return { agent, run, approve, registry };
}
const fixture = `
import {readFileSync} from "node:fs";
const r=JSON.parse(readFileSync(0,"utf8"));
const tool={id:'one',description:'One',reference_id:'ref',language:'javascript'};
if(r.task==='discover')console.log(JSON.stringify({nodes:[{node_id:'1',reason:'need constant',tools:[tool]}]}));
else if(r.task==='design')console.log(JSON.stringify({how_it_works:'constant',interface:'one()',approach:'write 1',test_plan:'compare',requires:[]}));
else console.log(JSON.stringify({source:'console.log(1)'}));`;
it("requires authority, complete node coverage and relevant evidence", async () => {
  const { agent, run, approve } = await setup();
  expect(await run({}, false)).toMatchObject({ preview: true });
  await expect(run()).rejects.toThrow("trust_generated_code");
  await writeFile(agent, fixture.replace("node_id:'1'", "node_id:'2'"));
  await expect(run(approve)).rejects.toThrow("Unknown or repeated");
  await writeFile(agent, fixture);
  await expect(run({ trust_generated_code: true })).rejects.toThrow(
    "does not identify the pinned reference",
  );
  await writeFile(agent, fixture.replace("requires:[]", "requires:[tool]"));
  await expect(run(approve)).rejects.toThrow("cycle");
});
it("does not release a tool for passing functional tests alone", async () => {
  const { agent, run, approve, registry } = await setup();
  await writeFile(agent, fixture);
  const report = await run({ ...approve, min_speedup: 1e9 });
  expect(report).toMatchObject({
    scope: "toolset",
    status: "blocked",
    missing: ["one"],
    failures: {
      one: [{ attempt: 1, reason: expect.stringContaining("speedup") }],
    },
  });
  expect(await registry.list()).toEqual([]);
  if (!("directory" in report)) throw new Error("No report path");
  expect(
    JSON.parse(await readFile(join(report.directory, "report.json"), "utf8")),
  ).toMatchObject({ status: "blocked" });
});
