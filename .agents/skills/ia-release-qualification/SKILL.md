---
name: ia-release-qualification
description: Prepare or validate a local Invent Anything npm release candidate, including version alignment, archive contents, and isolated installation.
---

# Qualify an IA release candidate

Follow [local release qualification](../../../docs/development/release.md). Update the package, lockfile, plugin manifests, MCP server descriptor and skill version together. Regenerate the runtime identity with `npm run metadata:generate`. Run `npm run metadata:check` before building.

Test a freshly built candidate using `npm run verify:package` and `npm run verify:package:smoke`. The smoke test installs the actual tarball in a temporary prefix and checks both CLI and MCP startup. Use the cache first. Keep platform-specific qualification separate, especially the target-built Windows addon and any real REA provider check. Record evidence and gaps with the release notes. Publication, tagging and distribution require their own authorization.
