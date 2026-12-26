// Exercise both real servers with deterministic design and code answers. No paid model.
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
if (!process.argv[2])
  throw new Error(
    "Pass an absolute path to the built REA scripts/rea.mjs launcher.",
  );
const root = await mkdtemp(join(tmpdir(), "ia-automation-"));
const workspace = join(root, "work");
const registry = join(root, "installed");
const refDir = join(root, "reference");
const agent = join(root, "fixture.mjs");
const client = new Client({ name: "ia-live-check", version: "1" });
const call = async (name, args) => {
  const result = await client.callTool(
    { name, arguments: args },
    { timeout: 240000 },
  );
  assert.ok(!result.isError, JSON.stringify(result.content).slice(0, 1600));
  return result.structuredContent;
};
try {
  await Promise.all([mkdir(workspace), mkdir(refDir)]);
  await writeFile(
    join(refDir, "package.json"),
    JSON.stringify({ name: "reference", type: "module", main: "count.mjs" }),
  );
  const refs = [];
  for (const id of ["count", "double"]) {
    const source =
      'import {readFileSync} from "node:fs";console.log(JSON.stringify(readFileSync(0).length * ' +
      (id === "count" ? 1 : 2) +
      "));";
    const path = join(refDir, id + ".mjs");
    await writeFile(path, source);
    refs.push({
      id,
      path,
      sha256: createHash("sha256").update(source).digest("hex"),
      language: "javascript",
      inputs: ["abc", "猫🍎"],
      research: {
        kind: "javascript",
        input_path: refDir,
        source_paths: [id + ".mjs"],
      },
    });
  }
  await writeFile(
    agent,
    `
 import {readFileSync} from "node:fs";
 const r=JSON.parse(readFileSync(0,"utf8"));
 const cap=id=>({id,description:id+" UTF-8 bytes",reference_id:id});
 const send=x=>console.log(JSON.stringify(x));
 if(r.task==="discover")send({nodes:[{node_id:"1",reason:"Byte length is needed for rendering",tools:[cap("double")]}]});
 else if(r.task==="design"){
 if(!r.evidence.evidence_id || r.evidence.operation!=="analyze_javascript_application")throw Error("Missing REA evidence.");
 send({how_it_works:"Read bytes from stdin, count and scale.",interface:r.tool.description,approach:"Read bytes into a vector.",test_plan:"Check bytes for ASCII and multibyte text.",requires:r.tool.id==="double"?[cap("count")]:[]});
 }else if(r.task==="implement"){
 const bad=r.tool.id==="count" && r.attempt===1;
 if(r.attempt===2 && !r.failures.length)throw Error("Missing repair feedback");
 send({source:bad?'fn main(){println!("0");}':'use std::io::{self,Read};fn main(){let mut b=Vec::new();io::stdin().read_to_end(&mut b).unwrap();println!("{}", b.len()*'+(r.tool.id==="count"?1:2)+');}'});
 }else throw Error("unexpected task");
 `,
  );
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/ia.mjs"), "mcp"],
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        IA_TOOL_HOME: registry,
      },
    }),
  );
  const sources = [{ basis: "observed", reference: "Test requirement 1" }];
  await call("start_invention", {
    workspace,
    name: "Measurement",
    goal: "Provide two byte metrics.",
    architecture_first: true,
  });
  await call("record_invention_knowledge", {
    workspace,
    node_id: "1",
    what_it_is: "Measurement task",
    what_it_does: "Exposes text metrics",
    sources,
  });
  await call("decide_invention_node", {
    workspace,
    node_id: "1",
    decision: {
      kind: "atomic_fact",
      statement: "The reporting interface is already defined.",
      sources,
    },
  });
  const automation = {
    workspace,
    agent: { command: [process.execPath, agent] },
    rea_command: [process.execPath, resolve(process.argv[2]), "mcp"],
    references: refs,
    attempts: 2,
    repeats: 1,
    min_speedup: 0.1,
    trust_generated_code: true,
  };
  const preview = await call("tool_creator", {
    action: "automate",
    automation,
  });
  assert.equal(preview.preview, true);
  const result = await call("tool_creator", {
    action: "automate",
    apply: true,
    automation,
  });
  assert.equal(
    result.status,
    "complete",
    JSON.stringify(result.blocked).slice(0, 1800),
  );
  assert.deepEqual(
    result.completed.map((t) => t.id),
    ["count", "double"],
  );
  assert.equal(result.failures.count.length, 1);
  assert.equal(
    (await call("ia_double", { input: "hello", apply: true })).output,
    10,
  );
  assert.ok(
    (await readFile(join(result.directory, "report.json"), "utf8")).includes(
      "reference_sha256",
    ),
  );
  const again = await call("tool_creator", {
    action: "automate",
    apply: true,
    automation,
  });
  assert.equal(again.completed.length, 0);
  assert.deepEqual(again.reused.sort(), ["count", "double"]);
  console.log(
    JSON.stringify(
      result.completed.map((t) => ({
        id: t.id,
        bytes: t.artifact_bytes,
        median_ratio: t.benchmark.speedup,
        attempts: (result.failures[t.id]?.length ?? 0) + 1,
      })),
    ),
  );
} finally {
  await client.close();
  await rm(root, { recursive: true, force: true });
}
