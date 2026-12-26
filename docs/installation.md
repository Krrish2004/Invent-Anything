# Install Invent Anything

Use a regular user account on Linux, macOS or WSL. You need Bash, Git, curl, tar, Node.js and npm, plus network access to GitHub and the npm registry. The reference toolchain is [Node.js 24.22.1](../.nvmrc) and the npm version in [package.json](../package.json). Supported Node ranges are `^22.23.4 || ^24.22.1 || >=26.12.1`. Allow several minutes and a few GB of free space for source builds.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.sh | bash
```

The command runs the [installer](../install.sh) under your account. It fetches the current IA main revision and a [pinned REA source revision](https://github.com/morluto/rea/commit/5dbc997d69e60b9b6b4578e7109ab53841825516), installs locked dependencies with npm, builds both projects and checks both MCP servers. Local and public installations use the same REA source. No GitHub login is required.

Install and sign in to your preferred coding host separately. Tool Creator needs a Rust compiler for Rust tools. Project-specific compilers and optional REA providers are separate prerequisites.

## Choose what changes

To inspect the script and preview the paths before installing, download it first.

```sh
curl -fsSL https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.sh -o install.sh
bash install.sh --dry-run
```

The preview checks prerequisites and launcher conflicts. Host configuration is checked during registration after the build.

| Option                              | Effect                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| `--hosts codex` or `--hosts claude` | Register both servers and skills with one client. The default is `both`.                |
| `--hosts none`                      | Install the commands and skip host configuration. Existing registrations stay in place. |
| `--no-path`                         | Leave shell startup files alone.                                                        |
| `--local`                           | Build IA from the checkout containing this script. Always rebuilds.                     |

For example, run `bash install.sh --hosts codex` or pass options directly through the pipe using `bash -s -- --hosts codex`.

## Verify the installation

Restart the terminal and selected clients. Run both checks.

```sh
ia mcp doctor --json
rea mcp doctor --json
```

Look for `ok: true` from IA and `healthy: true` from REA. Confirm both servers are enabled in the client and open the [Invent Anything skill](../skills/invent-anything/SKILL.md). The checks exercise MCP discovery. They do not use model credits or verify the client's login.

## Files and recovery

- Releases live under `~/.local/share/invent-anything/releases/`. The `current` link selects the active pair. Both clients use absolute launcher paths under `current/bin/`.
- The installer links `~/.local/bin/ia` and `~/.local/bin/rea`. If needed, it appends a marked PATH entry to `.bashrc`, `.zshrc` or `.profile`. If your shell skips that file, add `export PATH="$HOME/.local/bin:$PATH"` to its startup file.
- Codex uses `~/.codex/config.toml` and `~/.agents/skills/`. Claude Code uses `~/.claude.json` and `~/.claude/skills/`. Set `CODEX_HOME` or `CLAUDE_CONFIG_DIR` before running the installer to select custom configuration locations.
- Existing configuration files that need edits are backed up beside the originals with an `.ia-backup-*` suffix. Keep these private. Review any conflicting launcher, skill or server entry before moving it. An existing manual REA registration may already provide a connection you want to keep.
- If a build fails, the previous release stays active. On a first install, a registration failure can leave working commands in place. Resolve the reported conflict and rerun the command. If interrupted, confirm no installer is running before removing an empty `install.lock` directory under the installation root.

## Update or remove

Repeat the install command to update. Matching source revisions and Node executable paths reuse the active build and rerun health checks. Older release directories remain available. After checking the active link with `readlink ~/.local/share/invent-anything/current`, you can remove unused older builds.

To uninstall, close both hosts. Remove only the `ia` and `rea` server entries that point into this installation, and the `invent-anything` and `reverse-engineer-anything` skill links that point there. Remove the two managed launcher links, the marked PATH entry if no other commands need it, and the installation directory. Keep your project workspaces and their `.ia/` ledgers. Restore a whole backup only if you have made no later configuration edits.

## Develop from a checkout

```sh
npm ci
npm run build
node scripts/ia.mjs --help
```

This builds IA alone. Use `bash install.sh --local` for a separate user installation with REA. See [Contributing](../CONTRIBUTING.md) for checks.
