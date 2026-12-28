# Embedded research and Sculta-Pipe

After [installation](../../installation.md), check each runtime from the same terminal. In a source checkout replace `ia` with `node scripts/ia.mjs`.

```sh
ia mcp doctor --json
ia research mcp doctor --json
ia research --help
ia sculta --version
```

## Research a module

Connect the engineering server with `ia mcp` and the research server with `ia research mcp`. The latter runs bundled REA 7.1.0, whose default MCP catalog contains 303 tools, six prompts and one resource template. Run commands shown as `rea <arguments>` in the research guides using `ia research <arguments>`. Keep the research connection open through evidence export. [REA command reference](../../../research/README.md)

For clients that refresh tool lists, set `IA_MCP_TOOL_CATALOG_PROFILE=hot-cold` on the engineering connection and `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold` on the research connection. Use `discover_tools` on the appropriate server and refresh the list. Each server exposes its own `guided_workflows`.

1. Use IA's `research_module` workflow to frame the question for the mechanism or behavior you need to implement.
2. Inspect the authorized reference in REA and export the session with `export_evidence_bundle`. Keep the evidence IDs and the bundle's absolute path.
3. Attach the bundle to IA with `attach_project_evidence`. Use `record_invention_knowledge` with the exported bundle and IDs to cite findings in the node design. Record the reference version, findings, limitations and any unresolved question. Look up previous findings in the project's knowledge view. [Search project knowledge](project-operations.md#search-project-knowledge)

Optional provider engines have host, tool and license requirements. Check your target format and host operating system in the [REA provider guide](https://github.com/Krrish2004/Invent-Anything/blob/main/research/docs/reference/supported-targets.md).

## Sculta-Pipe modeling recipe

Write this model to `block.sculta`.

```text
block = box(2,3,4)
assert volume(block) == 24
```

Run the model through the bundled CLI.

```sh
ia sculta eval --strict --critique --json block.sculta
```

The box has volume 24 cubic model units and surface area 52 square model units. Run `ia sculta spec` for the language reference.

For interactive edits, configure your MCP client to run this command. Use a fresh journal path for each session. The journal records request arguments and responses.

```sh
ia sculta mcp --root /absolute/workspace --log /absolute/workspace/session.jsonl
```

| Tool      | Arguments                                      | Expected result                           |
| --------- | ---------------------------------------------- | ----------------------------------------- |
| `eval`    | `{"code":"block = box(2,3,4)","strict":true}`  | A watertight solid of volume 24           |
| `tx`      | `{"action":"checkpoint","tag":"original"}`     | A named checkpoint                        |
| `eval`    | `{"code":"block = block \u007c scale(2,1,1)"}` | Volume 48                                 |
| `inspect` | `{"lint":true}`                                | Current geometry and assembly diagnostics |
| `tx`      | `{"action":"rollback","tag":"original"}`       | Restores the named checkpoint             |
| `inspect` | `{}`                                           | Confirms volume 24                        |

Use `tx` with `{"action":"undo"}` to reverse the last edit. Read `sculta://spec` for the compact specification. A failed strict assertion restores the prior model. Save the source script to reconstruct a model after disconnecting. For reproducible tests see [release checks](../../development/release.md).
