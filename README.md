# Invent Anything

**Start here** — [IA product contract](docs/specs/invention/autonomous-delivery/spec.md) · [Implementation map](docs/specs/invention/autonomous-delivery/plan.md) · [Open verification work](docs/specs/invention/autonomous-delivery/tasks.md).

IA aims to take a goal, paper or SRS through recursive REA research, documented architecture, lightweight tools and delivery of the tested product. Tool provisioning is an intermediate milestone.

Invent Anything (IA) is engineering infrastructure for coding agents. It takes a software goal, tracks its decomposition into testable units, and checks how those units fit together as the project grows. A person or an agent can drive the workflow through the CLI or Model Context Protocol (MCP). Configured planners, builders and reviewers can automate parts of the workflow.

IA originally shipped in [Reverse Engineer Anything (REA)](https://github.com/morluto/rea). This repository provides a standalone CLI, MCP server and agent skill. The workflow can draw on software already present in the workspace and on evidence gathered from source, artifacts or exported REA evidence bundles.

## Build from source

Use the Node.js version in [`.nvmrc`](.nvmrc) and the npm version in [`package.json`](package.json).

```sh
npm ci
npm run build
node scripts/ia.mjs --help
```

The npm package is named `ia-agents` and exposes the `ia` command. To install a local build, run `npm pack` and install the resulting tarball with `npm install -g ./ia-agents-23.0.0.tgz`. Use `node scripts/ia.mjs` in place of `ia` when running directly from the checkout.

## Run an invention

The single-command workflow starts or resumes a workspace, plans the goal, builds and tests the leaves, then verifies the result. When no planner or builder is configured, it uses the installed Claude Code CLI. Custom commands run with your local permissions. Use a workspace you control and review its configuration before running them.

```sh
mkdir -p ./work/word-counter
ia invent word-counter \
  --goal "Build a CLI that counts whitespace-separated words from stdin." \
  --workspace "$PWD/work/word-counter" \
  --runner node --progress
```

For manual control, use `ia start-invention`, `ia record-invention-knowledge`, `ia decide-invention-node`, and `ia submit-invention-build`. The workspace retains its ledger, event log and configuration in `.ia/`. Inspect the tree with `ia inspect-invention "$PWD/work/word-counter" --view tree`.

### Start with architecture

For a research-led project, use the MCP prompt `invent_anything`. Give it the name and workspace, then set `source_reference` to the location of the paper, requirements specification or other design input. Identify its type with `input_kind`. The coding host reads the source and uses a separately connected REA server to examine authorized reference implementations when needed.

The prompt starts the ledger with `architecture_first: true`. You can pass that field directly to `start_invention` or use `ia start-invention --architecture-first` with a JSON request. Record the responsibilities and integration contracts, then ground each buildable leaf with an observed or derived source that cites an evidence ID. Record missing evidence or a blocker where research leaves an open question.

Use `inspect_invention` with `view: "architecture"` or run the CLI equivalent.

```sh
ia inspect-invention /absolute/path/to/workspace --view architecture --json
```

Save `architecture.markdown` to the project docs as a revisioned snapshot. `architecture.next` identifies the next ledger step, and `architecture.ready` reports whether the design is ready for implementation. Architecture-first projects must pass this design check before builds. Follow the full [architecture and research loop](docs/architecture/README.md).

## Tool Creator

Use `tool_creator` with `action: "automate"` to have a configured coding agent discover missing tools, analyze approved references with REA, generate code, retry failed comparisons and publish qualified tools. Review the [automation contract and permissions](docs/guides/invention/tool-creator.md#automate-discovery-through-publication) before applying.

REA MCP is required for evidence-backed architecture and tool development. Connect it alongside IA in the coding host. Use [Tool Creator](docs/guides/invention/tool-creator.md) to identify missing operations, create Rust-first tool projects and publish verified implementations to the same IA server. Check the live registry with `ia mcp doctor --json`.

## Connect an MCP client

Run `ia mcp` over standard input and output. Use this server entry in the MCP client's configuration once `ia` is on its PATH.

```json
{
  "mcpServers": {
    "ia": {
      "command": "ia",
      "args": ["mcp"]
    }
  }
}
```

For a source checkout, set `command` to `node` and `args` to `["/absolute/path/to/IA/scripts/ia.mjs", "mcp"]`. MCP exposes the individual workflow operations, such as `start_invention`, `inspect_invention` and `verify_invention`. The long-running `ia invent` command is CLI-only.

The single server advertises 22 built-in IA tools, any published local tools, and the `invent_anything` guided prompt. Input schemas default to `compact`. Set `IA_MCP_INPUT_SCHEMA_PROFILE=full` for expanded field descriptions. Outputs default to `full`. Clients with small frame limits can use `IA_MCP_OUTPUT_SCHEMA_PROFILE=compact` or `off`. These settings affect discovery only. The server still validates calls and results.

## Local plugins

Build the checkout first. Claude Code and Codex plugin manifests use the checkout launcher, which requires both `dist/` and `node_modules/` in the plugin directory. For Claude Code, run `claude --plugin-dir /absolute/path/to/IA` from your project. For Cursor and the Codex project configuration, put the local package's `ia` executable on PATH first. Enable only one IA registration per client. The [Invent Anything skill](skills/invent-anything/SKILL.md) and planner, builder and verifier prompts are available in the repository.

## Documentation and development

- [Workflow guide](docs/guides/invention/invent-anything.md)
- [Automated planning and building](docs/guides/invention/invent-anything-from-a-name.md)
- [Guides and specifications](docs/README.md)
- [Contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md)

Run `npm run check:fast` for static checks and `npm test` for the test suite.
