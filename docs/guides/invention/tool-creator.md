# Tool Creator

Tool Creator gives a coding agent a way to provision missing tools before it builds the main project. **REA MCP is a required dependency for the research loop.** Connect IA and REA to the same coding host. IA accepts exported REA bundles and does not require a live REA process to run already published tools.

### Identify missing capabilities

Start with `inspect_invention` using `view: "architecture"`. Once the architecture is ready, compare the required operations with `tool_creator` using `{"action":"list"}`. Decide whether the bottleneck is time, memory, context, repeated setup, or an operation available only through a GUI. Use REA to examine a representative input and the implementation behind that operation. Preserve the source, version, licensing constraints, limitations and expected behavior.

### Plan the toolset

Send this JSON to `tool_creator` or pass it as the request to `ia tool-creator`. Substitute your own absolute workspace path.

```json
{
  "action": "plan",
  "plan": {
    "workspace": "/work/engine",
    "tools": [
      {
        "id": "mesh_bounds",
        "description": "Read XYZ triples from stdin and return the minimum and maximum coordinates as JSON.",
        "reference": "Bounding box operation in the authorized mesh editor source",
        "language": "rust",
        "depends_on": []
      }
    ]
  }
}
```

Inspect the returned order and reuse candidates. Change `action` to `create` and add `"apply": true` to create child projects under `.ia/tools/`. The parent records required IDs in `.ia/toolset.json`. Child projects record their contracts in `.ia/tool-project.json`. Saved declarations cannot be silently replaced. Missing prerequisites prevent builds. For another layer of missing tools, repeat the same workflow in the child workspace.

### Design and verify

The host uses the ordinary IA knowledge, decision and build tools for each child. Preserve real REA evidence IDs, supply the matching exported bundle, and save the architecture Markdown before coding. Compare tests with the reference program, include edge cases and establish measured resource budgets. Prefer a single Rust source file compiled with `rustc` and the standard library. A standalone Node.js module is also supported. The runtime feeds UTF-8 text to stdin, closes it, and requires one JSON value on stdout. Independent cases run in fresh processes.

### Publish and reuse

Send `action: "publish"` with `apply: true` and a `publish` object containing the following fields.

| Field                                        | Meaning                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| `workspace`, `id`, `description`, `language` | Child workspace and its declared contract. Language is `rust` or `javascript`. |
| `source`, `source_sha256`                    | Relative source path and approved SHA-256 from the verified build              |
| `evidence_bundle`                            | Absolute path of an exported REA bundle covering the cited mechanisms          |
| `cases`                                      | One to 64 objects with `input` as text and `expected` as a JSON value          |
| `max_bytes`, `max_ms`                        | Artifact size up to 64 MiB and elapsed time per case up to 10,000 ms           |

Publication reruns verification, checks source identity and evidence, builds in a private directory, and compares the results with the supplied cases. An existing ID cannot be overwritten. Choose a new versioned ID for changed behavior. The registry defaults to `~/.local/share/ia/tools` and can be changed with `IA_TOOL_HOME`.

Call the resulting `ia_mesh_bounds` with `{"input":"0 1 2\n3 4 5","apply":true}`. Clients without live catalog refresh can reconnect or call `tool_creator` with `{"action":"run","id":"mesh_bounds","input":"0 1 2\n3 4 5","apply":true}`. Run `ia mcp doctor --json` to check discovery. Review the source before authorization. Compilation, acceptance tests and tool invocations run with the local account's permissions. The process supervisor does not provide a sandbox. Passing the supplied cases and budgets alone does not prove an improvement over the original.

## Automate discovery through publication

Use the same `tool_creator` operation with `action: "automate"`. The input contract below shows a preview. Replace the example paths, digest and workloads with the real ones. The parent must already have a ready architecture-first design. For a goal, paper or SRS start with the host's `invent_anything` workflow. The host supplies approved references and retains responsibility for parent implementation and acceptance.

```json
{
  "action": "automate",
  "apply": false,
  "automation": {
    "workspace": "/work/engine",
    "agent": {
      "command": ["node", "/opt/IA/examples/tool-agent-codex.mjs"],
      "timeout_ms": 600000
    },
    "rea_command": ["node", "/opt/rea/scripts/rea.mjs", "mcp"],
    "references": [
      {
        "id": "bounds",
        "path": "/work/reference/bounds.mjs",
        "language": "javascript",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
        "inputs": ["0 1 2\n3 4 5", "-1 -2 -3\n0 0 0"],
        "research": {
          "kind": "javascript",
          "input_path": "/work/reference",
          "source_paths": ["bounds.mjs"]
        }
      }
    ],
    "max_tools": 16,
    "attempts": 3,
    "repeats": 3,
    "min_speedup": 1.2,
    "max_ms": 5000,
    "max_bytes": 4194304,
    "trust_generated_code": false
  }
}
```

Preview checks the request and architecture and reports the selected scope. It runs no agent or reference. For an explicitly authorized run, set both `apply` and `automation.trust_generated_code` to true. This delegates compilation and execution of agent-generated code to IA under your account. Use an isolated environment appropriate to that trust. The agent command inherits the host environment and may use paid model calls. Its stdin contains the architecture, research excerpts and earlier failure messages. Use a trusted agent and approved data only.

The [Codex example](../../../examples/README.md) is optional. A different host can implement the same stdin/stdout protocol. Each invocation receives a task, instructions, a requested answer shape and task context. Return exactly one JSON object. The configured agent selects capabilities, produces a grounded design for each one and writes proposed source. IA checks node coverage, dependency order, evidence, expected outputs and budgets. It never executes reference paths proposed by the model.

| Task        | Expected result                                                                                                                                                  |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `discover`  | One entry in `nodes` per architecture node with `node_id`, `reason` and `tools`. Each requested tool has an ID, description, reference ID and optional language. |
| `design`    | `how_it_works`, `interface`, `approach`, `test_plan` and `requires` listing smaller capabilities. Each new dependency repeats this step.                         |
| `implement` | A standalone `source` string matching the agreed design. Later attempts receive earlier source and diagnostics.                                                  |

For live JavaScript analysis, IA launches a dedicated REA MCP session and exports its evidence. For a pre-analyzed reference, use `research` with `kind: "bundle"`, `evidence_bundle` and `evidence_id`. Use the record for the pinned artifact. If a separate analogue supplies the mechanism, provide an explicit `relationship` and record its limitations. A native reference uses `language: "rust"` with an already compiled executable. An application without a deterministic stdin/JSON interface needs an approved wrapper. IA cannot automatically find arbitrary external software, acquire rights or choose the right workload without context.

The first measured round and repeated rounds compare exact JSON outputs with alternating execution order. Each process starts fresh. The `cold` field is the first measured round after preflight, with no cache flush. The speedup is the reference median divided by the proposed tool's median on repeated runs. On supported Linux hosts the first workload gets an additional GNU time pass for CPU and maximum resident set size. This RSS measurement is not an aggregate peak across concurrent processes. Use optional `max_cpu_ms` and `max_rss_bytes` to require those measurements and thresholds. The benchmark checks deterministic success outputs. The host must supplement it for numerical tolerances, invalid input behavior, interaction costs and whole-application quality.

Inspect `.ia/tool-run-*/architecture.md`, `plan.json` and `report.json` and the child design snapshots. A blocked candidate cannot enter the registry. Review the recorded attempts and open requirements, refine the design or reference, and resume. A response with `scope: "toolset"` and `status: "complete"` means provisioning finished. **Return to the parent project.** Build, integrate, verify the files and event log, and check the original acceptance matrix. See [AD-06 through AD-08](../../specs/invention/autonomous-delivery/spec.md).

To reproduce the integration test with the built sibling REA repository and Rust installed, run `node scripts/verify-tool-automation.mjs ../rea/scripts/rea.mjs`. It runs a deterministic fixture agent, live REA analysis and real Rust programs in a temporary workspace. Its relaxed speed threshold tests the workflow independently of host noise. It cannot substantiate a speedup claim.

### Optional specialist enrollment

After publishing a generated tool, follow the [specialist guide](specialists.md) with kind `generated` and its installed `ia_<id>` name. Use that same name as the single operation. Describe the installed revision before enrollment. Keep the ordinary tool usable without the worker. Export the adapter separately only when distribution is authorized. A changed revision requires a new compatibility check and registration.
