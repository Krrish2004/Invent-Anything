![Invent Anything — Design, research and test software with your coding agent](docs/media/hero.png)

# Invent Anything

**Invent Anything (IA)** gives Codex, Claude Code and other MCP clients a persistent workspace for software projects. Start with a goal, a paper or a requirements document. Your agent can trace a design decision back to a reference, see which modules depend on it and rerun the affected tests after a change.

[Install](#install) · [Try Pulse](#start-a-project) · [MCP setup](#connect-an-mcp-client) · [Documentation](docs/README.md) · [Release notes](CHANGELOG.md)

## How the agent works

![The IA workflow. Design modules and tests, research mechanisms with REA, prepare tools, integrate the parts and verify the result. Failed checks return to the affected design.](docs/media/workflow.png)

IA records the architecture, evidence, file ownership and test results in `.ia/`. The bundled **Reverse Engineer Anything (REA)** runtime studies reference software and exports evidence. When a build needs a missing operation, **Tool Creator** can compare a new tool against a reference, publish it locally and return to the original project.

The agent checks the working product against your original request. You can inspect the evidence, reopen a decision or continue in another session. [Architecture walkthrough](docs/architecture/README.md) · [Tool Creator](docs/guides/invention/tool-creator.md) · [Project history](docs/guides/invention/project-operations.md)

## Install

Use Git and Node.js with npm. The Linux release checks use Node.js 24.22.1 and npm 11.16.0. Run the installer as your regular user.

**From the 1.2.0 candidate source directory** on Linux, macOS, Windows or WSL

```sh
node scripts/install-source.mjs --local
```

**From GitHub** using the current `main` branch

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

On Windows, use `curl.exe` in PowerShell or Command Prompt. The installer builds IA and REA together, checks both servers and registers them with Codex and Claude Code. Add `--hosts none` to the local installer command for a CLI-only setup.

Restart your terminal and coding host, then check the installation.

```sh
ia --version
ia doctor --check-mcp --json
```

Look for `"healthy":true`. The [installation guide](docs/installation.md) covers local npm archives, setup previews, other clients, updates and rollback. Native Windows and macOS qualification is still pending.

## Start a project

Open an empty project directory and choose the `invent_anything` MCP prompt or the [Invent Anything skill](skills/invent-anything/SKILL.md). Try this request.

> Build Pulse, a command-line program that reads one number per line from stdin. Print the count and arithmetic mean as JSON. For invalid input, report the line number and exit with an error. Show me the design, test both paths and demonstrate the result for 3, 6 and 9.

For a paper or specification, give the agent the source path and identify which result or requirement to reproduce. Use `resume_invention` in the same workspace to continue later. [All nine guided workflows](docs/guides/invention/invent-anything.md#guided-workflows)

### See it work

[![Pulse walkthrough from reference analysis to five passing tests](docs/media/demo.gif)](docs/media/demo.mp4)

The 23-second walkthrough uses a synthetic JavaScript reference and real CLI calls. The two modules parse readings and compute the summary. Five tests check the implementation, including the error path. The example returns `{"count":3,"mean":6}` and identifies an invalid value on line 2.

[Run the example locally](docs/guides/invention/pulse.md) · [Watch the MP4](docs/media/demo.mp4) · [Inspect the design](docs/media/architecture.png) · [View the test results](docs/media/terminal.png)

## Connect an MCP client

Use one `ia` executable and a separate connection for each service you need. The default installer configures engineering and research. Add Sculta for geometry work.

| Service | Command           | Use it for                                                                    |
| ------- | ----------------- | ----------------------------------------------------------------------------- |
| IA      | `ia mcp`          | Plan modules, coordinate builds and verify delivery with 47 built-in tools.   |
| REA     | `ia research mcp` | Inspect authorized references and export evidence with 303 research tools.    |
| Sculta  | `ia sculta mcp`   | Evaluate Sculta-Pipe, inspect geometry, manage checkpoints and export models. |

Clients that refresh their tool lists can use progressive discovery. Set `IA_MCP_TOOL_CATALOG_PROFILE=hot-cold` for IA and `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold` for REA. The initial catalogs contain six and five entries respectively. Use `discover_tools` to activate additional operations. [Catalog configuration](docs/guides/invention/mcp-discovery.md)

## Work from the terminal

```sh
ia guided-workflows --json
ia guidance --query "architecture first" --limit 3 --json
ia research --help
ia sculta spec
```

To plan and build a project from the terminal, configure your planner and builder or use the default Claude Code CLI. These commands run with your account's permissions.

```sh
mkdir -p ./work/word-counter
ia invent word-counter \
  --goal "Build a CLI that counts whitespace-separated words from stdin." \
  --workspace "$PWD/work/word-counter" --runner node --progress
ia inspect-invention "$PWD/work/word-counter" --view tree
```

[Planner and builder configuration](docs/guides/invention/invent-anything-from-a-name.md) · [Manual CLI walkthrough](docs/guides/invention/invent-anything.md) · [Sculta-Pipe recipe](docs/guides/invention/embedded-research.md)

## Develop and verify

```sh
npm ci
npm run build
npm run check:fast
npm test
```

The first build installs the research runtime's locked dependencies. For local plugins, build the checkout before loading its manifest. Enable one registration per service in each client.

- [Product contract](docs/specs/invention/autonomous-delivery/spec.md) and [delivery checklist](docs/specs/invention/autonomous-delivery/tasks.md)
- [Contributor guide](CONTRIBUTING.md) and [security reporting](SECURITY.md)
- [Capability inventory](docs/development/capabilities.md) and [verification limits](docs/development/engineering-status.md)
- [Release checks and Sculta figure sources](docs/development/release.md#rebuild-the-figures)
- [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md)
