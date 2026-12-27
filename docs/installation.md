# Install Invent Anything

These instructions cover IA 1.1.0. The [optional specialist runtime](guides/invention/specialists.md) requires this checkout and separate setup. Already have the checkout? Run `bash install.sh --local --hosts both` at its root to build that copy with REA.

Use a regular user account on Linux, macOS or WSL. Building IA and REA from source requires Bash, Git, curl, tar, Node.js and npm, plus access to GitHub and the npm registry. The [pinned toolchain](../.nvmrc) uses Node.js 24.22.1 with npm pinned in [package.json](../package.json). Supported Node ranges are `^22.23.4 || ^24.22.1 || >=26.12.1`.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.sh | bash
```

The [source installer](../install.sh) fetches the current IA main revision and a [pinned REA source revision](https://github.com/morluto/rea/commit/5dbc997d69e60b9b6b4578e7109ab53841825516), installs locked dependencies, builds both projects and verifies both MCP servers. The install may take several minutes and several GB of free space.

Preview those paths and prerequisites before building.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.sh -o install.sh
bash install.sh --dry-run
```

| Source installer option                             | Effect                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------- |
| `--hosts both`                                      | Register Codex and Claude Code. This is the installer default.      |
| `--hosts auto`                                      | Register detected clients with automatic routes.                    |
| `--hosts codex`, `--hosts claude`, `--hosts cursor` | Register the selected client.                                       |
| `--hosts none`                                      | Install commands only.                                              |
| `--clients id,...`                                  | Register the specified automatic client IDs from `ia capabilities`. |
| `--no-path`                                         | Skip shell startup file changes.                                    |
| `--local`                                           | Build IA from the checkout containing `install.sh`.                 |

## Connect your clients

Install and sign in to your preferred coding client separately. With IA available, preview setup before applying it.

```sh
ia capabilities --json
ia setup --json
ia setup --clients codex,gemini_cli --json
ia setup --clients codex,gemini_cli --apply --json
ia setup --clients codex,gemini_cli --interactive
ia setup --clients vscode --json
```

`ia setup --interactive` prints the selected plan and waits for a line of input. Type `yes` to apply it. Press Enter, type `no`, or close stdin to decline. If the active release or planned client edits change while setup waits, preview again. The default previews without reading stdin, while `--apply` applies without prompting.

`ia setup` defaults to detecting clients through local settings paths. Its JSON output includes selected clients, planned config or skill changes, and separate command/argument arrays for both MCP services. The client inventory distinguishes automatic registration from manual setup; unknown detection is represented by `null`.

Automatic registration covers Codex, Claude Code, Cursor, CodeBuddy, Gemini CLI, Windsurf, Antigravity, WorkBuddy and Factory Droid. It adds both local stdio servers and links each skill where the route has a skill directory. For a manual route, use the command and arguments from the setup plan in the client's MCP settings. Import the skills where the client supports them. Cursor can also use the IA plugin.

Custom locations use the supported client environment variables. Codex reads `CODEX_HOME` for its config and links skills under `~/.agents/skills`. Claude Code uses `CLAUDE_CONFIG_DIR` for its config and skills when set. The Gemini and Factory paths support `GEMINI_CLI_HOME` and `FACTORY_HOME_OVERRIDE`. Use the same environment when previewing, applying and removing client entries.

## Diagnose a setup

```sh
ia doctor --json
ia doctor --check-mcp --workspace /absolute/project/path --json
ia providers --json
```

`ia doctor` reports the active source release or npm/checkout location, owned launchers, detected clients, prerequisite executables and registry readability. A workspace check reads `.ia/config.json` and looks up configured runner, planner, builder and reviewer commands without invoking them. `ia providers` discovers REA and other optional executables. Executable discovery leaves version, provider authentication and target-specific behavior unverified.

With `--check-mcp`, doctor launches the IA and REA stdio checks and reports both results. Run `ia mcp doctor --json` or `rea mcp doctor --json` for individual checks. Restart your terminal and configured clients after installation, then verify both servers appear in the client.

## Update, roll back or uninstall

```sh
ia update --json
ia update --apply --json
ia doctor --json
ia update --rollback build-RELEASE --json
ia update --rollback build-RELEASE --apply --json
ia uninstall --json
ia uninstall --apply --json
```

Source updates stage a complete pair and check MCP before activation. Host configs use absolute launcher paths under `~/.local/share/invent-anything/current/bin/` and follow the active release. Find retained release IDs in the doctor output. Rollback rechecks the selected pair before switching. The install lock serializes source installation, release activation and uninstall. If a failed process leaves an empty `install.lock`, confirm that no installation is running before removing it.

Host configuration edits preserve existing entries, stop on a conflict and create backup files beside changed existing configs using the suffix `.ia-backup-*`. Backups can contain secrets from the original settings. Review the differences before restoring one, since restoring the entire file can overwrite later edits.

Uninstall previews or removes the managed current link, owned launcher links and matching entries and skills from the automatic client routes. It retains older releases, configuration backups, workspaces, invention ledgers and the shared `~/.local/bin` PATH line. Manually remove manual registrations and any client entries you customized. Use a retained release ID to reactivate the commands afterward if required, then run setup to reconnect clients.

## Use an npm archive

A qualified IA archive can be installed with `npm install --global /path/to/ia-agents.tgz`. Install a compatible REA separately and make `rea` available on PATH before applying managed client registration. Local project dependencies and transient npm caches are suitable for command execution. Persistent global client registration requires a global package.

The package in this checkout is private. Use an available archive or a source install. For global npm installations from a registry with an available release, `ia update --version VERSION [--apply]` delegates to npm with the exact requested version. Use `ia update --archive /path/to/ia-agents.tgz [--apply]` to install a local update or restore a previous archive. IA inspects the archive manifest before installation and checks the updated MCP server reports the requested version. Global npm uninstall delegates removal of IA to npm and retains separately managed REA. Client setup, update and uninstall require no new system-wide prerequisites beyond the selected route.

## Develop from a checkout

```sh
npm ci
npm run build
node scripts/ia.mjs --help
node scripts/ia.mjs setup --local --hosts none --json
```

This builds IA in the checkout. Use `bash install.sh --local` or apply the setup plan to put the paired source release under your user installation root. See [Contributing](../CONTRIBUTING.md) for development checks.
