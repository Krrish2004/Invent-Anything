![Invent Anything — Engineering workflow for Codex and Claude Code](docs/media/hero.png)

# Invent Anything

[![npm version](https://img.shields.io/npm/v/ia-agents?label=ia-agents)](https://www.npmjs.com/package/ia-agents)

Give **Codex or Claude Code** a goal, research paper or software requirements specification. IA helps the agent design the system, research each module with [REA](https://github.com/morluto/rea), build missing tools and test the product against the original request. The workspace keeps the architecture, evidence and decisions so another session can pick up the work.

[Install](#install) · [Try a project](#start-a-project) · [Watch the demo](#see-it-work) · [47 tools](docs/guides/invention/tool-inventory.md) · [Nine workflows](docs/guides/invention/invent-anything.md#guided-workflows) · [Local specialists](#local-tool-specialists) · [Docs](docs/README.md)

## Install

**Run one command as your regular user.** Have Git, curl and Node.js with npm on PATH. The tested Linux build uses Node.js 24.22.1. Use x64 Node.js on Windows.

**Linux, macOS or WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

**Windows 10 or 11 · PowerShell or Command Prompt**

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

The [installer](install.cjs) fetches IA and a pinned revision of [morluto/rea](https://github.com/morluto/rea), builds both on your machine and checks both MCP servers before switching releases. It adds the `ia` and `rea` commands, registers Codex and Claude Code and links their skills. Windows setup can download a temporary compiler for the native modules.

![IA coordinates design and verification. REA analyzes reference implementations. Both build locally and connect to the coding host.](docs/media/installation.png)

Restart your terminal and coding host. To check both servers, run `ia doctor --check-mcp --json` and look for `"healthy":true`. The [installation guide](docs/installation.md) covers prerequisites, platform verification, preview, other clients, updates and rollback.

<details>
<summary>Install from a local checkout or use the published CLI</summary>

From the checkout root, run `node scripts/install-source.mjs --local` to build that copy with REA. To install only the commands, add `--hosts none`.

The [published IA 1.1.0 package](https://www.npmjs.com/package/ia-agents/v/1.1.0) predates the new installer and optional specialist runtime. For a separate npm installation, run `npm install -g ia-agents@1.1.0 rea-agents` and [connect the servers manually](#connect-an-mcp-client).

</details>

## Start a project

Open a project directory in your coding host. Try this request with the Invent Anything skill or the `invent_anything` MCP prompt.

> Build Pulse, a CLI that reads one number per line from standard input and prints the count and mean as JSON. Reject invalid lines with a useful error. Use IA to design the architecture first. Research comparable implementations with REA, document the design, then build and test the CLI. Show me the result for 3, 6 and 9.

For a paper or SRS, supply its path as `source_reference` and set `input_kind` in the prompt. The agent identifies relevant implementations and asks you for a specific missing source, version or authorized local copy when necessary.

### Choose a workflow

In the source build, run `ia guided-workflows --json` or call `guided_workflows` with `{"action":"list"}`. Use `invent_anything` for the full project or choose a focused prompt such as `research_module`, `create_toolset` or `verify_delivery`. [See all nine workflows and examples](docs/guides/invention/invent-anything.md#guided-workflows).

### Continue after an interruption

Open the same workspace and choose `resume_invention`. Ask the agent to compare the current design with the original request, review unresolved questions and continue from the last verified step. The [project records guide](docs/guides/invention/project-operations.md) covers requirement changes, evidence bundles and handoff to another workspace.

## See it work

[![Watch Pulse go from design to verification](docs/media/demo.gif)](https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/docs/media/demo.mp4)

**[Watch the 23-second MP4](https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/docs/media/demo.mp4)** · This scripted walkthrough shows selected CLI output from IA 1.1.0. REA analyzes a synthetic JavaScript reference. IA records the design and checks the build. Pulse passes five tests, returns `{"count":3,"mean":6}` for the sample input and reports an invalid number on line 2.

| Architecture at revision 7                                                                                  | Project verification                                                                                  |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [![Two modules ready to build with REA evidence](docs/media/architecture.png)](docs/media/architecture.png) | [![Five tests passed and no verification problems](docs/media/terminal.png)](docs/media/terminal.png) |

## How the agent works

![IA maps requirements to modules, REA studies each mechanism, Tool Creator supplies missing tools, and the host verifies delivery.](docs/media/workflow.png)

1. **Design the product.** The host turns the original request into responsibilities, interfaces and acceptance checks. IA records them in the workspace ledger.
2. **Research each module.** The host uses REA to inspect existing software and records implementation details and evidence in the architecture. For unfamiliar behavior, it decomposes the module and repeats the process. Unresolved questions stay visible.
3. **Prepare the tools.** Once the design is ready, the host checks what it can reuse. [Tool Creator](docs/guides/invention/tool-creator.md) helps it develop lightweight, Rust-first alternatives for missing operations, compare them with references and publish qualified tools on the same IA server. The agent then returns to the parent project.
4. **Build and verify.** IA tracks changes, runs checks and reports failures. The host compares the working product with the original request, decides whether the design still fits and continues wherever work remains.

Read the [architecture walkthrough](docs/architecture/README.md), [product contract](docs/specs/invention/autonomous-delivery/spec.md) and [outstanding verification work](docs/specs/invention/autonomous-delivery/tasks.md). The Pulse example demonstrates a bounded workflow. Delivery of arbitrary projects still depends on the coding model, available evidence and test coverage.

## Local tool specialists

**Experimental · Source checkout · Off by default**

A specialist learns how the coding agent uses one registered tool. For example, the agent might repeatedly use a mesh inspector to measure parts against design constraints. With permission, IA records the visible inputs and the agent’s accepted decisions. A local model can practice alongside the agent without changing the project.

![An orange tool adapter above the shared frozen Qwen3.5-4B model. Training changes the adapter weights.](docs/media/specialists.png)

- **Teaching.** Codex or Claude Code does the work. With training permission, IA reserves ten new demonstrations at a time and trains the adapter when the worker is idle.
- **Delegation.** After 100 distinct trained assignments by default, the local specialist can lead the next eligible task if the worker is idle and local execution is authorized. Only successfully installed updates count. The host checks each result against the request.
- **Recovery.** The host can send up to two corrections. If work remains, the original session takes over with the existing task state and confirmed actions intact. An approved recovery can become a new demonstration.

The [operator guide](docs/guides/invention/specialists.md) covers the separate Linux workers, data permissions and five extra controls on the same IA MCP server. A trusted host integration must supply the conversation callbacks. The [verification record](https://github.com/Krrish2004/Invent-Anything/blob/main/Future-Work/implementation-notes.md#implementation-evidence-by-scenario) covers synthetic sessions and a miniature CPU model. Live host recovery, full-size GPU training and token savings still need measurement.

## Work from the terminal

The single-command workflow starts or resumes a workspace, plans the goal, builds and tests the leaves, then verifies the result. When no planner or builder is configured, it uses the installed Claude Code CLI. Custom commands run with your local permissions. Use a workspace you control and review its configuration before running them.

```sh
mkdir -p ./work/word-counter
ia invent word-counter \
  --goal "Build a CLI that counts whitespace-separated words from stdin." \
  --workspace "$PWD/work/word-counter" \
  --runner node --progress
```

For manual control, use `ia start-invention`, `ia record-invention-knowledge`, `ia decide-invention-node`, and `ia submit-invention-build`. The workspace retains its ledger, event log and configuration in `.ia/`. Inspect the tree with `ia inspect-invention "$PWD/work/word-counter" --view tree`.

For the research workflow use the guided MCP prompt, which starts with `architecture_first: true`. Inspect its current design from the CLI.

```sh
ia inspect-invention /absolute/path/to/workspace --view architecture --json
```

Save `architecture.markdown` as a revisioned snapshot in the project docs. Check `architecture.next` for the next step and `architecture.ready` for structural readiness.

For an Internet Archive reference you have permission to acquire, a build from source includes `ia torrent-find search.json` and `ia torrent-download download.json`, also available as the MCP tools `torrent_find` and `torrent_download`. Search sends the query to Internet Archive. Download previews offline by default. Applied downloads use HTTPS web seeds and verify every torrent piece. Verify the item's rights and upstream integrity before inspecting it with REA. [Find and acquire an archival reference](docs/guides/invention/invent-anything.md#find-and-acquire-an-archival-reference).

## Connect an MCP client

The source installer configures Claude Code and Codex automatically. If you installed through npm or use another client, add two stdio servers in your client’s MCP settings.

| Server                    | Command | Arguments |
| ------------------------- | ------- | --------- |
| Invent Anything           | `ia`    | `mcp`     |
| Reverse Engineer Anything | `rea`   | `mcp`     |

Restart your client and confirm both servers are connected. If the client cannot find a command, use its absolute path. See [how to verify both servers](docs/installation.md#diagnose-a-setup).

### Choose how tools load

The default catalog advertises 47 built-in tools plus any tools you publish locally. A configured [specialist session](docs/guides/invention/mcp-discovery.md#optional-session-controls) adds five controls, bringing the full catalog to 52 before local additions. Clients that refresh their tool list can start with a smaller catalog and use `discover_tools` to activate more tools on demand. Preview the change, apply it, then restart the MCP connection.

```sh
ia config --set IA_MCP_TOOL_CATALOG_PROFILE=hot-cold --json
ia config --set IA_MCP_TOOL_CATALOG_PROFILE=hot-cold --apply --json
```

![Estimated context for one guidance lookup was 311,077 tokens with the full catalog and 72,582 with progressive discovery.](docs/media/discovery.png)

In this [local benchmark](docs/development/engineering-status.md#guidance-lookup-benchmark), both profiles returned the same section. Repeat lookups with the catalog already loaded used an estimated 718 tokens in either profile. Actual model usage depends on the client and task.

See [MCP discovery, resource templates and completions](docs/guides/invention/mcp-discovery.md) and [settings, search and saved CLI results](docs/guides/invention/engineering.md).

Input schemas default to `compact`. Set `IA_MCP_INPUT_SCHEMA_PROFILE=full` for expanded field descriptions. Outputs default to `full`. Clients with small frame limits can use `IA_MCP_OUTPUT_SCHEMA_PROFILE=compact` or `off`. These settings affect discovery only. The server still validates calls and results.

## Local plugins

Build the checkout first. Claude Code and Codex plugin manifests use the checkout launcher, which requires both `dist/` and `node_modules/` in the plugin directory. For Claude Code, run `claude --plugin-dir /absolute/path/to/IA` from your project. For Cursor and the Codex project configuration, put the local package's `ia` executable on PATH first. Enable only one IA registration per client. The [Invent Anything skill](skills/invent-anything/SKILL.md) and planner, builder and verifier prompts are available in the repository.

## Documentation and development

- [What was tested and what remains open](docs/development/engineering-status.md)
- [IA and REA capability audit](docs/audits/2026-12-27-rea-comparison/README.md)
- [Workflow guide](docs/guides/invention/invent-anything.md)
- [Automated planning and building](docs/guides/invention/invent-anything-from-a-name.md)
- [Guides and specifications](docs/README.md)
- [Contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md)

Run `npm run check:fast` for static checks and `npm test` for the test suite.

The [Sculta models and rendering script](https://github.com/Krrish2004/Invent-Anything/tree/main/docs/media/source) in the source checkout reproduce the header, installation, workflow, discovery and specialist figures. See the [figure build instructions](docs/development/release.md#rebuild-the-figures).
