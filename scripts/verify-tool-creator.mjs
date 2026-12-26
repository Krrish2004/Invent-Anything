import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const bundle = resolve(process.argv[2] ?? ".cache/research/reference.json");
const ref = JSON.parse(await readFile(bundle)).records.find(
  (r) => r.operation === "analyze_javascript_application",
);
assert.ok(
  ref?.normalized_result.graph.edges.some(
    (e) => e.properties.exported_name === "postOrder",
  ),
  "Supply a REA JavaScript evidence bundle covering inventionTreeShape.js",
);
const home = await mkdtemp(resolve(tmpdir(), "ia-registry-"));
const parent = await mkdtemp(resolve(tmpdir(), "ia-project-"));
let client;
const connect = async () => {
  client = new Client({ name: "tool-check", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("scripts/ia.mjs"), "mcp"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        IA_TOOL_HOME: home,
      },
    }),
  );
};
const call = async (name, args = {}, error = false) => {
  const r = await client.callTool({ name, arguments: args });
  assert.equal(
    Boolean(r.isError),
    error,
    JSON.stringify(r.content).slice(0, 800),
  );
  return r.structuredContent;
};
const first = async (workspace) => {
  await call("record_invention_knowledge", {
    workspace,
    node_id: "1",
    what_it_is: "Traversal",
    what_it_does: "Visits fixed tree in postorder",
    how_it_works:
      "Left, right, then parent as in inventionTreeShape.js walk().",
    sources: [
      {
        basis: "derived",
        reference: "REA graph and reading of inventionTreeShape.js",
        evidence_id: ref.evidence_id,
      },
    ],
    evidence_bundle: bundle,
  });
  await call("decide_invention_node", {
    workspace,
    node_id: "1",
    decision: {
      kind: "buildable",
      interface: "stdin 3 ids",
      approach: "Visit children first",
      test_plan: "Verify postorder sequence",
      estimated_loc: 8,
    },
  });
  const snap = (
    await call("inspect_invention", { workspace, view: "architecture" })
  ).architecture;
  assert.equal(snap.ready, true);
  await writeFile(workspace + "/ARCHITECTURE.md", snap.markdown);
};
try {
  await connect();
  await call("start_invention", {
    workspace: parent,
    architecture_first: true,
    name: "Inspect",
    goal: "Postorder traversal of a three-node tree",
  });
  const id = "postorder_three",
    description =
      "Input three integers parent left right. Output postorder array.";
  const plan = {
    workspace: parent,
    tools: [{ id, description, reference: "inventionTreeShape.js" }],
  };
  await call("tool_creator", { action: "plan", plan }, true);
  await first(parent);
  const created = await call("tool_creator", {
    action: "create",
    plan,
    apply: true,
  });
  const workspace = created.projects[0].workspace;
  await call(
    "submit_invention_build",
    {
      workspace: parent,
      node_id: "1",
      files: ["x.rs"],
      test_files: ["test.mjs"],
      test_command: [process.execPath, "test.mjs"],
    },
    true,
  );
  await first(workspace);
  const source = "tool.rs";
  const code =
    'use std::io::{self,Read};\nfn main(){let mut s=String::new();io::stdin().read_to_string(&mut s).unwrap();let v:Vec<i32>=s.split_whitespace().map(|s|s.parse().unwrap()).collect();println!("{:?}",[v[1],v[2],v[0]]);}';
  const test =
    "import {execFileSync as run} from 'node:child_process';import assert from 'node:assert/strict';run('rustc',['tool.rs','-o','candidate']);assert.deepEqual(JSON.parse(run('./candidate',[],{input:'1 2 3'})),[2,3,1]);";
  await writeFile(workspace + "/sample.test.mjs", test);
  await writeFile(workspace + "/" + source, code);
  const built = await call("submit_invention_build", {
    workspace,
    node_id: "1",
    files: [source],
    test_files: ["sample.test.mjs"],
    test_command: [process.execPath, "sample.test.mjs"],
  });
  assert.equal(built.build.passed, true, JSON.stringify(built.build));
  const publish = {
    id,
    description,
    language: "rust",
    workspace,
    source,
    source_sha256: createHash("sha256").update(code).digest("hex"),
    max_ms: 5000,
    max_bytes: 8000000,
    cases: [
      { input: "4 5 6", expected: [5, 6, 4] },
      { input: "-1 2 3", expected: [2, 3, -1] },
    ],
    evidence_bundle: bundle,
  };
  await call("tool_creator", { action: "publish", publish }, true);
  const installed = await call("tool_creator", {
    action: "publish",
    apply: true,
    publish,
  });
  console.log(home, installed);
  const check = async () => {
    assert.ok(
      (await client.listTools()).tools.some((t) => t.name === "ia_" + id),
    );
    assert.deepEqual(
      (await call("ia_" + id, { input: "11 12 13", apply: true })).output,
      [12, 13, 11],
    );
  };
  await check();
  await client.close();
  await connect();
  await check();
  assert.equal(
    (await call("tool_creator", { action: "plan", plan })).projects.length,
    0,
  );
  console.log("OK - live discovery, restart and reuse");
} finally {
  await client?.close();
  await Promise.all(
    [home, parent].map((path) => rm(path, { recursive: true, force: true })),
  );
}
