# Install Invent Anything

Use one command to build IA and its required dependency [REA](https://github.com/morluto/rea) on your computer. Both run as local MCP servers. You do not need a separate REA installation.

## Before you start

Use your regular account. Install Git and Node.js with npm, then check that `git --version`, `node --version` and `npm --version` work in the same terminal. The projects support Node.js `^22.23.4 || ^24.22.1 || >=26.12.1`. For a reproducible build, use [Node.js 24.22.1](../.nvmrc) and the [project npm version](../package.json). Allow several GB of free space and network access to GitHub and the npm registry. Install and sign in to your preferred coding host separately.

| Platform          | What the installer uses                                             | Verification                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux             | Git, curl, Node.js and npm                                          | Both source builds and MCP health checks passed in an isolated Linux home.                                                                    |
| macOS             | The same tools, with zsh or another configured shell                | The shared Unix code path was tested on Linux. A native macOS run is pending.                                                                 |
| Windows 10/11 x64 | Git for Windows, x64 Node.js, npm, PowerShell, curl.exe and tar.exe | Windows Node under Wine exercised host registration, launchers and rollback. A complete native Windows installation still needs verification. |
| WSL               | Use the Linux command inside the distribution.                      | Files and clients belong to that Linux environment.                                                                                           |

## Run the installer

**Linux, macOS or WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

**Windows PowerShell or Command Prompt**

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node
```

![Two local source builds connect IA and REA to the same coding host.](media/installation.png)

The [bootstrap](../install.cjs) checks out IA main in a temporary directory. The [source installer](../scripts/install-source.mjs) stages IA and its embedded [research source](../research/README.md) from the same checkout. It uses each lockfile, builds both runtimes locally and verifies both MCP servers before activation. Repeating a remote install reuses a matching active release and runs the checks again. Existing unrelated launchers or conflicting host entries stop activation.

On Windows the installer uses GNU MinGW-w64 to compile the native modules for both projects. If a suitable toolchain is missing, it fetches a [pinned portable WinLibs archive](https://github.com/brechtsanders/winlibs_mingw/releases/tag/16.2.0posix-23.1.3-14.0.0-ucrt-r3) of about 276 MB. It verifies the archive and the Node.js headers from nodejs.org with SHA-256 before extraction. The temporary compiler stays off the system PATH and is removed after compilation. Use a local drive that supports directory junctions.

The setup includes both commands, host configuration and skills.

### Preview or customize

To inspect the bootstrap before running it, download the script first. On Windows use `curl.exe` in place of `curl`. Preview fetches a temporary checkout and leaves the installation and host configuration unchanged.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs -o install.cjs
node install.cjs --dry-run
node install.cjs --hosts codex
```

From a source checkout run `node scripts/install-source.mjs --local`. The existing `bash install.sh --local` command also works on Unix.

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

`ia setup` defaults to detecting clients through local settings paths. Its JSON output includes selected clients, planned config or skill changes, and separate command/argument arrays for both MCP services. The client inventory distinguishes automatic registration from manual setup; unknown detection is represented by `null`.

Automatic registration covers Codex, Claude Code, Cursor, CodeBuddy, Gemini CLI, Windsurf, Antigravity, WorkBuddy and Factory Droid. It adds both local stdio servers and links each skill where the route has a skill directory. For a manual route, use the command and arguments from the setup plan in the client's MCP settings. Import the skills where the client supports them. Cursor can also use the IA plugin.

Custom locations use the supported client environment variables. Codex reads `CODEX_HOME` for its config and links skills under `~/.agents/skills`. Claude Code uses `CLAUDE_CONFIG_DIR` for its config and skills when set. The Gemini and Factory paths support `GEMINI_CLI_HOME` and `FACTORY_HOME_OVERRIDE`. Use the same environment when previewing, applying and removing client entries.

## Diagnose a setup

Open a new terminal and run `ia doctor --check-mcp --json`. A healthy setup reports both servers. If the shell cannot find the commands, check `~/.local/bin` on Unix or `%USERPROFILE%\.local\bin` on Windows. The installer backs up an existing profile or user PATH before editing it. Windows may require signing out and back in to pick up the new PATH. You can also run `& "$HOME\.local\bin\ia.cmd" doctor --check-mcp --json` in PowerShell.

If a build fails, check the first failing Git, npm or compiler message and retry the same command. For an unmanaged launcher or host conflict, inspect the named path and back up any existing integration before moving it. To leave host configuration unchanged, use `--hosts none`.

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

Source updates stage a complete pair and check MCP before activation. Unix hosts point at the launchers under `~/.local/share/invent-anything/current/bin/`. Windows hosts use the active release’s runtime junction and the corresponding script. Keep the Node installation available for any release you plan to restore. Both follow the active release. Find retained release IDs in the doctor output. Rollback rechecks the selected pair before switching. The install lock serializes source installation, release activation and uninstall. If a failed process leaves an empty `install.lock`, confirm that no installation is running before removing it.

Host configuration edits preserve existing entries, stop on a conflict and create backup files beside changed existing configs using the suffix `.ia-backup-*`. Backups can contain secrets from the original settings. Review the differences before restoring one, since restoring the entire file can overwrite later edits.

Uninstall previews or removes the managed current link, owned launchers and matching entries and skills from the automatic client routes. It retains older releases, configuration backups, workspaces, invention ledgers and the shared user PATH entry. Manually remove manual registrations and any client entries you customized. Use a retained release ID to reactivate the commands afterward if required, then run setup to reconnect clients.

## Use an npm archive

Install a qualified archive with `npm install --global /path/to/ia-agents.tgz`. Allow the IA postinstall script to install the embedded research runtime's locked production dependencies. With lifecycle scripts disabled, run `npm run postinstall` in the installed IA package before starting research. A populated npm cache supports offline installation. Check `ia research mcp doctor --json` and `ia sculta --version`. Persistent global client registration requires a global package.

The package in this checkout is private. Use an available archive or a source install. For global npm installations from a registry with an available release, `ia update --version VERSION [--apply]` delegates to npm with the exact requested version. Use `ia update --archive /path/to/ia-agents.tgz [--apply]` to install a local update or restore a previous archive. IA inspects the archive manifest before installation and checks the updated MCP server reports the requested version. Global npm uninstall delegates removal of IA to npm and retains separately managed REA. Client setup, update and uninstall require no new system-wide prerequisites beyond the selected route.

## Develop from a checkout

```sh
npm ci
npm run build
node scripts/ia.mjs --help
node scripts/ia.mjs setup --local --hosts none --json
```

The first build installs the research dependencies from the nested lockfile. After changing that lockfile run `npm --prefix research ci`. Use `node scripts/install-source.mjs --local` or apply the setup plan to put the paired source release under your user installation root. See [Contributing](../CONTRIBUTING.md) for development checks.
