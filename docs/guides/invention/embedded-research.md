# Embedded research and Sculta-Pipe

After [installation](../../installation.md), check each runtime from the same terminal. In a source checkout replace `ia` with `node scripts/ia.mjs`.

```sh
ia mcp doctor --json
ia research mcp doctor --json
ia research --help
ia sculta --version
```

## Research a module

Connect the engineering server with `ia mcp` and the research server with `ia research mcp`. The latter runs the [complete REA command surface](../../../research/README.md). A command shown as `rea <arguments>` in the research guides can be invoked with `ia research <arguments>`. Session state belongs to the running server. Keep the research session open through evidence export.

For clients that refresh tool lists, set `IA_MCP_TOOL_CATALOG_PROFILE=hot-cold` on the engineering connection and `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold` on the research connection. Use `discover_tools` on the appropriate server and refresh the list. Each server exposes its own `guided_workflows`. For example, choose `research_module` on IA to frame the question, then use the research catalog to inspect the approved reference.

Export the resulting bundle with REA's `export_evidence_bundle`. Supply its absolute path to IA's `attach_project_evidence`. Use `record_invention_knowledge` with the original bundle and IDs to cite findings in the design. Preserve uncertainty and source identity. Search previous work using the [knowledge view](project-operations.md#search-project-knowledge). Provider availability depends on the local tools, licenses, supported hardware and execution permissions for that operation.

## Sculta-Pipe modeling recipe

Write this model to `block.sculta`.

```text
block = box(2,3,4)
assert volume(block) == 24
```

Run `ia sculta eval --strict --critique --json block.sculta`. The box has volume 24 and surface area 52 in model units. Use `ia sculta spec` for the language reference. For an interactive model launch `ia sculta mcp --root /absolute/workspace --log /absolute/workspace/session.jsonl` from an MCP client. Use a fresh journal path for each session. The log includes request arguments and responses.

| Tool      | Arguments                                      | Expected result                           |
| --------- | ---------------------------------------------- | ----------------------------------------- |
| `eval`    | `{"code":"block = box(2,3,4)","strict":true}`  | A watertight solid of volume 24           |
| `tx`      | `{"action":"checkpoint","tag":"original"}`     | A named checkpoint                        |
| `eval`    | `{"code":"block = block \u007c scale(2,1,1)"}` | Volume 48                                 |
| `inspect` | `{"lint":true}`                                | Current geometry and assembly diagnostics |
| `tx`      | `{"action":"rollback","tag":"original"}`       | Volume 24 on the next inspection          |

Use `tx` with `{"action":"undo"}` to reverse the last edit. Read `sculta://spec` for the compact specification. A failed strict assertion restores the prior model. Save the source script to reconstruct a model after disconnecting. For reproducible tests see [release checks](../../development/release.md).
