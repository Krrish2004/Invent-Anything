![Invent Anything — Engineering workflow for Codex and Claude Code](docs/media/hero.png)

# Invent Anything

[![npm version](https://img.shields.io/npm/v/ia-agents?label=ia-agents)](https://www.npmjs.com/package/ia-agents)

Give Claude Code or Codex a goal, research paper or software requirements specification. **Invent Anything (IA)** keeps the architecture, research evidence, build history and verification results together as the agent works toward a tested product.

[Install](#install) · [Watch the demo](#see-it-work) · [Workflow guide](docs/guides/invention/invent-anything.md) · [Tool Creator](docs/guides/invention/tool-creator.md) · [All documentation](docs/README.md)

## Install

Choose one installation method. Both use Node.js 24.22.1 with npm and include [Reverse Engineer Anything (REA)](https://github.com/morluto/rea), IA’s required research companion.

### Install the CLIs with npm

```sh
npm install -g ia-agents rea-agents
```

This installs the latest releases of [ia-agents](https://www.npmjs.com/package/ia-agents) and [rea-agents](https://www.npmjs.com/package/rea-agents). Run `ia mcp doctor --json` to check IA, then [connect both servers](#connect-an-mcp-client) in your coding host.

### Set up Codex and Claude Code automatically

For a new machine, use the source installer on Linux, macOS or WSL. You’ll also need Bash, curl, Git and tar. Run as your normal user.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.sh | bash
```

The [installer](install.sh) builds IA from the main branch and REA from a pinned source revision. It adds both commands, connects both MCP servers and installs their skills for Codex and Claude Code. Restart your terminal and coding host. You need a signed-in coding host to drive the workflow.

[Preview changes, choose a host, update or uninstall](docs/installation.md)

## Start a project

Open a project directory in your coding host. Try this request with the Invent Anything skill or the `invent_anything` MCP prompt.

> Build Pulse, a CLI that reads one number per line from standard input and prints the count and mean as JSON. Reject invalid lines with a useful error. Use IA to design the architecture first. Research comparable implementations with REA, document the design, then build and test the CLI. Show me the result for 3, 6 and 9.

For a paper or SRS, supply its path as `source_reference` and set `input_kind` in the prompt. Give the host access to the document and the reference implementations you want it to study.

### Choose a workflow

In the source build, run `ia guided-workflows --json` or call `guided_workflows` with `{"action":"list"}`. Use `invent_anything` for the full project or choose a focused prompt such as `research_module`, `create_toolset` or `verify_delivery`. [See all nine workflows and examples](docs/guides/invention/invent-anything.md#guided-workflows).

## See it work

[![Watch Pulse go from design to verification](docs/media/demo.gif)](https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/docs/media/demo.mp4)

**[Watch the 23-second MP4](https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/docs/media/demo.mp4)** · The demo shows a real Pulse run using source version 23.0.0. The first public npm release is [1.0.0](https://www.npmjs.com/package/ia-agents/v/1.0.0). The parser and summary module passed integration, all five tests passed, and the CLI returned `{"count":3,"mean":6}`.

| Architecture at revision 7                                                                                  | Project verification                                                                                  |
| ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [![Two modules ready to build with REA evidence](docs/media/architecture.png)](docs/media/architecture.png) | [![Five tests passed and no verification problems](docs/media/terminal.png)](docs/media/terminal.png) |

## How the agent works

1. **Design the product.** The host turns the original request into responsibilities, interfaces and acceptance checks. IA records them in the workspace ledger.
2. **Research each module.** The host uses REA to inspect existing software and records implementation details and evidence in the architecture. For unfamiliar behavior, it decomposes the module and repeats the process. Unresolved questions stay visible.
3. **Prepare the tools.** The host checks what it can reuse. [Tool Creator](docs/guides/invention/tool-creator.md) helps it develop lightweight, Rust-first alternatives for missing operations, compare them with references and publish qualified tools on the same IA server.
4. **Build and verify.** IA tracks changes, runs checks and reports failures. The host compares the working product with the original request, decides whether the design still fits and continues wherever work remains.

Read the [architecture walkthrough](docs/architecture/README.md), [product contract](docs/specs/invention/autonomous-delivery/spec.md) and [outstanding verification work](docs/specs/invention/autonomous-delivery/tasks.md). The Pulse example demonstrates a bounded workflow. Delivery of arbitrary projects still depends on the coding model, available evidence and test coverage.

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

Restart your client and confirm both servers are connected. If the client cannot find a command, use its absolute path. See [how to verify both servers](docs/installation.md#verify-the-installation).

The source checkout provides [25 built-in tools](docs/guides/invention/tool-inventory.md) and [nine guided workflows](docs/guides/invention/invent-anything.md#guided-workflows). The npm release `ia-agents@1.0.0` provides 22 tools and the `invent_anything` prompt. Both also expose locally published tools.

Input schemas default to `compact`. Set `IA_MCP_INPUT_SCHEMA_PROFILE=full` for expanded field descriptions. Outputs default to `full`. Clients with small frame limits can use `IA_MCP_OUTPUT_SCHEMA_PROFILE=compact` or `off`. These settings affect discovery only. The server still validates calls and results.

## Local plugins

Build the checkout first. Claude Code and Codex plugin manifests use the checkout launcher, which requires both `dist/` and `node_modules/` in the plugin directory. For Claude Code, run `claude --plugin-dir /absolute/path/to/IA` from your project. For Cursor and the Codex project configuration, put the local package's `ia` executable on PATH first. Enable only one IA registration per client. The [Invent Anything skill](skills/invent-anything/SKILL.md) and planner, builder and verifier prompts are available in the repository.

## Documentation and development

- [Workflow guide](docs/guides/invention/invent-anything.md)
- [Automated planning and building](docs/guides/invention/invent-anything-from-a-name.md)
- [Guides and specifications](docs/README.md)
- [Contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md)

Run `npm run check:fast` for static checks and `npm test` for the test suite.

The header assembly was [modeled in Sculta](docs/media/source/core.sculta). [Rebuild the figure](docs/media/source/render.sh) with Sculta and librsvg.
