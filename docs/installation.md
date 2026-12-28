# Install Invent Anything

Use the source installer to build IA and its bundled REA 7.1.0 research runtime in one operation. Codex and Claude Code can connect to both local MCP servers. IA also includes the Sculta-Pipe CLI and MCP server for geometry. [REA and Sculta guide](guides/invention/embedded-research.md)

## Before you start

Use your regular account. Install Git and Node.js with npm, then check that `git --version`, `node --version` and `npm --version` work in the same terminal. The projects support Node.js `^22.23.4 || ^24.22.1 || >=26.12.1`. For a reproducible build, use [Node.js 24.22.1](../.nvmrc) and the [project npm version](../package.json). Allow several GB of free space and network access to GitHub and the npm registry. Install and sign in to your preferred coding host separately.

| Platform          | What the installer uses                                             | Verification                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux             | Git, curl, Node.js and npm                                          | Both source builds and MCP health checks passed in an isolated Linux home.                                                                    |
| macOS             | The same tools, with zsh or another configured shell                | The shared Unix code path was tested on Linux. A native macOS run is pending.                                                                 |
| Windows 10/11 x64 | Git for Windows, x64 Node.js, npm, PowerShell, curl.exe and tar.exe | Windows Node under Wine exercised host registration, launchers and rollback. A complete native Windows installation still needs verification. |
| WSL               | Use the Linux command inside the distribution.                      | Files and clients belong to that Linux environment.                                                                                           |

## Run the installer

From an IA 1.2.0 candidate checkout, install that revision with one command on Linux, macOS, Windows or WSL.

```sh
node scripts/install-source.mjs --local
```

The remote bootstrap below installs the current GitHub `main`. Use the checkout command to test a local candidate.

**Linux, macOS or WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

**Windows PowerShell or Command Prompt**

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

![One CLI starts separate MCP sessions for engineering, reference research and geometry.](media/installation.png)

The bootstrap checks out IA main in a temporary directory. The source installer stages IA and its embedded research source from the same checkout. It uses each lockfile, builds both Node.js runtimes locally and checks both MCP servers before activation. Repeating a remote install reuses a matching active release and reruns the checks. Existing unrelated launchers or conflicting host entries stop activation. [Bootstrap](../install.cjs) · [Source installer](../scripts/install-source.mjs)

On Windows the installer uses GNU MinGW-w64 to compile the native modules for both projects. If a suitable toolchain is missing, it fetches a [pinned portable WinLibs archive](https://github.com/brechtsanders/winlibs_mingw/releases/tag/16.2.0posix-23.1.3-14.0.0-ucrt-r3) of about 276 MB. It verifies the archive and the Node.js headers from nodejs.org with SHA-256 before extraction. The temporary compiler stays off the system PATH and is removed after compilation. Use a local drive that supports directory junctions.

The source installation adds the `ia` and `rea` commands, client configuration and skills for the selected hosts. Sculta-Pipe runs through `ia sculta`.

### Preview or customize

To inspect the bootstrap before running it, download the script first. On Windows use `curl.exe` in place of `curl`. Preview fetches a temporary checkout and leaves the installation and host configuration unchanged.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs -o install.cjs
node install.cjs --dry-run
node install.cjs --hosts codex
```

On Unix, `bash install.sh --local` also installs from the source checkout.

| Source installer option                             | Effect                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------- |
| `--hosts both`                                      | Register Codex and Claude Code. This is the installer default.      |
| `--hosts auto`                                      | Register detected clients with automatic routes.                    |
| `--hosts codex`, `--hosts claude`, `--hosts cursor` | Register the selected client.                                       |
| `--hosts none`                                      | Install commands only.                                              |
| `--clients id,...`                                  | Register the specified automatic client IDs from `ia capabilities`. |
| `--no-path`                                         | Leave the user PATH and shell startup files untouched.              |
| `--local`                                           | Use with the checkout’s `scripts/install-source.mjs` entry point.   |

## Connect your clients

Codex and Claude Code are configured by default. To change the selected clients later, preview setup before applying it.

```sh
ia capabilities --json
ia setup --json
ia setup --clients codex,gemini_cli --json
ia setup --clients codex,gemini_cli --apply --json
ia setup --clients codex,gemini_cli --interactive
ia setup --clients vscode --json
```

`ia setup --interactive` prints the selected plan and waits for a line of input. Type `yes` to apply it. Press Enter, type `no`, or close stdin to decline. If the active release or planned client edits change while setup waits, preview again. The default previews without reading stdin, while `--apply` applies without prompting.

`ia setup` defaults to detecting clients through local settings paths. Its JSON output includes selected clients, planned config or skill changes, and separate command and argument arrays for IA and REA. The client inventory identifies automatic and manual registration routes and returns `null` when detection is unknown.

Automatic registration covers Codex, Claude Code, Cursor, CodeBuddy, Gemini CLI, Windsurf, Antigravity, WorkBuddy and Factory Droid. It adds both local stdio servers and links each skill where the route has a skill directory. For a manual route, use the command and arguments from the setup plan in the client's MCP settings. Import the skills where the client supports them. Cursor can also use the IA plugin.

To add Sculta-Pipe, register `ia` with arguments `sculta mcp` as a separate stdio server. See the modeling recipe for workspace and journal arguments. [Sculta-Pipe modeling recipe](guides/invention/embedded-research.md#sculta-pipe-modeling-recipe)

Custom locations use the supported client environment variables. Codex reads `CODEX_HOME` for its config and links skills under `~/.agents/skills`. Claude Code uses `CLAUDE_CONFIG_DIR` for its config and skills when set. The Gemini and Factory paths support `GEMINI_CLI_HOME` and `FACTORY_HOME_OVERRIDE`. Use the same environment when previewing, applying and removing client entries.

## Diagnose a setup

Open a new terminal and run `ia doctor --check-mcp --json`. A healthy setup reports both servers. If the shell cannot find the commands, check `~/.local/bin` on Unix or `%USERPROFILE%\.local\bin` on Windows. The installer backs up an existing profile or user PATH before editing it. Windows may require signing out and back in to pick up the new PATH. You can also run `& "$HOME\.local\bin\ia.cmd" doctor --check-mcp --json` in PowerShell.

If a build fails, check the first failing Git, npm or compiler message and retry the same command. For an unmanaged launcher or host conflict, inspect the named path and back up any existing integration before moving it. To leave host configuration unchanged, use `--hosts none`.

```sh
ia doctor --json
ia doctor --check-mcp --workspace /absolute/project/path --json
ia providers --json
ia sculta --version
```

`ia doctor` reports the active source release or npm/checkout location, owned launchers, detected clients, prerequisite executables and registry readability. A workspace check reads `.ia/config.json` and looks up configured runner, planner, builder and reviewer commands without invoking them. `ia providers` discovers REA and other optional executables. Executable discovery leaves version, provider authentication and target-specific behavior unverified.

With `--check-mcp`, doctor launches the IA and REA stdio checks and reports both results. Run `ia mcp doctor --json` or `ia research mcp doctor --json` for individual checks. Restart your terminal and configured clients after installation, then verify both servers appear in the client.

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

Source updates stage a complete pair and check MCP before activation. Unix hosts point at the launchers under `~/.local/share/invent-anything/current/bin/`. Windows hosts use the active release’s runtime junction and the corresponding script. Keep the Node installation available for any release you plan to restore. Both follow the active release. Find retained release IDs in the doctor output. Rollback rechecks the selected pair before switching. The install lock serializes source installation, release activation and uninstall. If a failed process leaves an empty `install.lock`, confirm that no installation is running before removing it.

Host configuration edits preserve existing entries, stop on a conflict and create backup files beside changed existing configs using the suffix `.ia-backup-*`. Backups can contain secrets from the original settings. Review the differences before restoring one, since restoring the entire file can overwrite later edits.

Uninstall previews or removes the managed current link, owned launchers and matching entries and skills from the automatic client routes. It retains older releases, configuration backups, workspaces, invention ledgers and the shared user PATH entry. Manually remove manual registrations and any client entries you customized. Use a retained release ID to reactivate the commands afterward if required, then run setup to reconnect clients.

## Use an npm archive

Use a trusted archive and verify its checksum against the release manifest. With npm 11.16.0, allow IA to install its embedded research dependencies.

```sh
npm install --global --allow-scripts=ia-agents /path/to/ia-agents-1.2.0.tgz
ia --version
ia doctor --check-mcp --json
ia sculta --version
```

If npm skips lifecycle scripts, run `npm run postinstall` inside the installed IA package and repeat the health checks. Offline installation requires cached dependencies. Persistent client registration requires a global installation.

To upgrade an existing global installation, review the preview before applying it.

```sh
ia update --archive /path/to/ia-agents-1.2.0.tgz --json
ia update --archive /path/to/ia-agents-1.2.0.tgz --apply --json
ia doctor --check-mcp --json
```

The package in this checkout is private. Use an available archive or a source install. For global npm installations from a registry with an available release, `ia update --version VERSION [--apply]` delegates to npm with the exact requested version. Use `ia update --archive /path/to/ia-agents.tgz [--apply]` to install a local update or restore a previous archive. IA inspects the archive manifest before installation and checks the updated MCP server reports the requested version. Global npm uninstall delegates removal of IA to npm and retains separately managed REA. Client setup, update and uninstall require no new system-wide prerequisites beyond the selected route.

## Develop from a checkout

```sh
npm ci
npm run build
node scripts/ia.mjs --help
node scripts/ia.mjs setup --local --hosts none --json
```

The first build installs the research dependencies from the nested lockfile. After changing that lockfile run `npm --prefix research ci`. Use `node scripts/install-source.mjs --local` or apply the setup plan to put the paired source release under your user installation root. See [Contributing](../CONTRIBUTING.md) for development checks.
