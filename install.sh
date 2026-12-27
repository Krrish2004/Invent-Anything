#!/usr/bin/env bash
{
# Keep the original Bash entry point for checkouts and curl installations.
set -euo pipefail
if [[ -n "${BASH_SOURCE[0]:-}" && -f "$(dirname "${BASH_SOURCE[0]}")/scripts/install-source.mjs" ]]; then
  exec node "$(dirname "${BASH_SOURCE[0]}")/scripts/install-source.mjs" "$@"
fi
curl -fsSL --retry 3 https://raw.githubusercontent.com/Krrish2004/Invent-Anything/main/install.cjs | node - "$@"
}
