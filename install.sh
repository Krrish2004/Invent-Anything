#!/usr/bin/env bash
{
# Parse this whole group before executing a piped download.
set -euo pipefail
umask 077

repo=Krrish2004/Invent-Anything
rea_repo=https://github.com/morluto/rea.git
rea_rev=5dbc997d69e60b9b6b4578e7109ab53841825516
root="${HOME:?HOME must be set}/.local/share/invent-anything"
bin="$HOME/.local/bin"
hosts=both
clients=''
approved_host_plan=''
approved_current=''
dry=false
local_source=false
path_setup=true
die() { printf 'IA setup failed: %s\n' "$*" >&2; exit 1; }
while (( $# )); do
  case "$1" in
    --hosts) (( $# >= 2 )) || die "Choose both, codex, claude or none for --hosts. Auto and cursor are also supported."; shift; hosts="$1" ;;
    --clients) (( $# >= 2 )) || die "Provide comma-separated client IDs for --clients."; shift; clients="$1" ;;
    --approved-host-plan) (( $# >= 2 )) || die "Missing approved host plan."; shift; approved_host_plan="$1" ;;
    --approved-current) (( $# >= 2 )) || die "Missing approved current release."; shift; approved_current="$1" ;;
    --dry-run) dry=true ;;
    --local) local_source=true ;;
    --no-path) path_setup=false ;;
    -h|--help)
      echo "Usage: bash install.sh [--local] [--hosts auto|both|codex|claude|cursor|none] [--clients id,...] [--no-path] [--dry-run]"
      exit 0 ;;
    *) die "Unknown option $1. Try --help." ;;
  esac
  shift
done
case "$hosts" in auto|both|codex|claude|cursor|none) ;; *) die "Choose both, codex, claude or none for --hosts. Auto and cursor are also supported." ;; esac
case "$(uname -s)" in Linux|Darwin) ;; *) die "Use Linux, macOS or a Linux shell inside WSL." ;; esac
for cmd in git node npm tar; do command -v "$cmd" >/dev/null || die "Install $cmd and retry."; done
node -e 'const [major,minor,patch]=process.versions.node.split(".").map(Number);const at=(m,p)=>minor>m||(minor===m&&patch>=p);process.exit((major===22&&at(23,4))||(major===24&&at(22,1))||(major===26&&at(12,1))||major>26?0:1)' || die "Node.js $(node -v) is unsupported. Use Node 24.22.1 or newer in the 24.x line."
node_bin="$(node -p 'process.execPath')"
if $local_source; then
  source_dir="$(cd "$(dirname "${BASH_SOURCE[0]:-install.sh}")" && pwd -P)"
  [[ -f "$source_dir/scripts/ia.mjs" ]] || die "Run --local from an IA source checkout."
  revision=local
elif $dry; then
  revision=main
else
  command -v curl >/dev/null || die "Install curl and retry."
  revision="$(git ls-remote "https://github.com/$repo.git" refs/heads/main | cut -f1)" || die "Could not reach $repo."
  [[ "$revision" =~ ^[a-f0-9]{40}$ ]] || die "Could not identify the IA source revision."
fi
printf 'Install IA (%s) and build REA (%s) from source.\n' "$revision" "$rea_rev"
printf 'Location: %s\nLaunchers: %s/{ia,rea}\nMCP servers and skills: %s\n' "$root" "$bin" "${clients:-$hosts}"
profile=''
if $path_setup && [[ ":${PATH}:" != *":$bin:"* ]]; then
  shell_name="${SHELL:-bash}"
  case "${shell_name##*/}" in
    zsh) profile="$HOME/.zshrc" ;;
    bash) profile="$HOME/.bashrc" ;;
    *) profile="$HOME/.profile" ;;
  esac
  echo "Add $bin to PATH in $profile if needed (back up first)."
fi
for name in ia rea; do
  target="$bin/$name"
  if [[ -e "$target" || -L "$target" ]]; then
    [[ -L "$target" && "$(readlink "$target")" == "$root/current/bin/$name" ]] || die "Existing $target is unmanaged. Move it aside before installing."
  fi
done
[[ ! -e "$root/current" || -L "$root/current" ]] || die "$root/current is not a managed symlink."
if [[ -L "$root/current" ]]; then
  [[ "$(readlink "$root/current")" == "$root/releases/build-"* && -f "$root/current/.ia-release" ]] || die "Unmanaged release link at $root/current."
fi
if $dry; then echo "Preview only. No files written."; exit 0; fi

mkdir -p "$root/releases" "$bin"
mkdir "$root/install.lock" 2>/dev/null || die "Installation already running. Check $root/install.lock."
stage=''
cleanup() {
  if [[ -n "$stage" && -d "$stage" && "$(readlink "$root/current" || true)" != "$stage" ]]; then
    "$node_bin" -e 'require("node:fs").rmSync(process.argv[1],{recursive:true,force:true})' "$stage"
  fi
  rmdir "$root/install.lock" || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
export HUSKY=0 TURBO_TELEMETRY_DISABLED=1
export GOMAXPROCS="${GOMAXPROCS:-3}" GOMEMLIMIT="${GOMEMLIMIT:-2800MiB}"
key="$revision $rea_rev $node_bin"
active="$root/current"
if [[ -n "$approved_host_plan" ]]; then
  [[ "$approved_host_plan" =~ ^[a-f0-9]{64}$ ]] || die "Invalid approved host plan."
  current_target="$("$node_bin" -e 'const fs=require("node:fs"),path=require("node:path");const current=process.argv[1];try{process.stdout.write(path.resolve(path.dirname(current),fs.readlinkSync(current)))}catch(error){if(error.code!=="ENOENT")throw error}' "$active")"
  [[ "$current_target" == "$approved_current" ]] || die "The active installation changed. Preview setup again."
fi
if ! $local_source && [[ -f "$active/.ia-release" && "$(cat "$active/.ia-release")" == "$key" ]]; then
  echo "This revision is installed. Checking both servers."
  release="$active"
else
  stage="$(mktemp -d "$root/releases/build-XXXXXXXX")"
  release="$stage"
  mkdir "$release/ia" "$release/rea" "$release/bin"
  echo "[1/4] Fetching IA and REA sources"
  if $local_source; then
    (cd "$source_dir" && tar -cf - package.json package-lock.json .npmrc .nvmrc tsconfig.json tsconfig.build.json src scripts specialists/agent/*.py specialists/agent/pyproject.toml specialists/model/*.py specialists/model/pyproject.toml specialists/model/README.md specialists/agent/README.md specialists/model/requirements.lock specialists/agent/requirements.lock skills bridge examples docs/guides/invention docs/specs/invention docs/architecture docs/installation.md docs/development .claude/agents mcp.json THIRD_PARTY_NOTICES.md .claude-plugin .codex-plugin .cursor-plugin server.json LICENSE README.md install.sh) | tar -xf - -C "$release/ia"
  else
    curl -fsSL --retry 3 "https://codeload.github.com/$repo/tar.gz/$revision" | tar -xz --exclude="*/Future-Work" --strip-components=1 -C "$release/ia"
  fi
  git -C "$release/rea" init -q
  git -C "$release/rea" fetch -q --depth=1 "$rea_repo" "$rea_rev"
  git -C "$release/rea" checkout -q --detach "$rea_rev"
  [[ "$(git -C "$release/rea" rev-parse HEAD)" == "$rea_rev" ]] || die "REA revision mismatch."
  printf '%s\n' "$key" > "$release/.ia-release"
  for name in rea ia; do
    echo "[2/4] Building $name with locked dependencies"
    if ! (cd "$release/$name" && npm ci --include=dev --no-audit --no-fund && npm run build) > "$release/$name-build.log" 2>&1; then
      tail -35 "$release/$name-build.log" >&2
      die "Could not build $name. The previous installation is unchanged."
    fi
    printf '#!/usr/bin/env bash\nexec %q %q "$@"\n' "$node_bin" "$active/$name/scripts/$name.mjs" > "$release/bin/$name"
    chmod 755 "$release/bin/$name"
  done
fi
echo "[3/4] Checking both MCP servers"
for name in rea ia; do
  "$node_bin" "$release/$name/scripts/$name.mjs" mcp doctor --json | "$node_bin" -e '
    const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    if (!(result.healthy ?? result.ok)) { console.error(result); process.exit(1); }
    const inventory = result.inventory ?? result;
    console.log(result.server.name, result.server.version, "ready,", inventory.tools.observed, "tools");
  ' || die "$name MCP check failed."
done
echo "[4/4] Connecting coding hosts"
if [[ -n "$clients" ]]; then
  IA_APPROVED_HOST_PLAN="$approved_host_plan" "$node_bin" "$release/ia/scripts/register-hosts.mjs" --activate "$release" "$active" "$hosts" "$clients"
else
  IA_APPROVED_HOST_PLAN="$approved_host_plan" "$node_bin" "$release/ia/scripts/register-hosts.mjs" --activate "$release" "$active" "$hosts"
fi
if [[ -n "$profile" ]]; then
  marker='# Invent Anything user commands'
  if ! grep -Fqx "$marker" "$profile" 2>/dev/null; then
    if [[ -f "$profile" ]]; then cp -p "$profile" "$profile.ia-backup-$(date +%Y%m%d%H%M%S)-$$"; fi
    printf '\n%s\nexport PATH="$HOME/.local/bin:$PATH"\n' "$marker" >> "$profile"
  fi
fi
printf 'Installed IA and REA. Restart your terminal and selected hosts.\nTry: "%s/ia" mcp doctor --json\n' "$bin"
}
