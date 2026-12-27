---
name: ia-tool-maintenance
description: Implement or audit a change to an IA CLI or MCP tool, including parity, authority, Evidence, and focused verification.
---

# Maintain IA tools

Read the [tool inventory](../../../docs/guides/invention/tool-inventory.md) and the affected section of the [product contract](../../../docs/specs/invention/autonomous-delivery/spec.md). Start with the operation a coding host needs and the smallest useful result. Work from the owning schema and application workflow into the CLI and MCP adapters.

Check how the same request behaves at both public boundaries. Preserve optional fields, approval and preview semantics, evidence provenance, and exact failure reasons. Cover interruption at each applicable ownership transition and exercise cleanup retry where the operation retains resources. Prefer a focused boundary test with the real command or tool. Describe provider fixtures and real-provider runs separately.

For a performance change, compare equivalent completed work and report time, tokens, CPU and memory where measured. Keep full evidence available behind bounded responses. Update product guidance and its conformance checks when the advertised workflow changes.
