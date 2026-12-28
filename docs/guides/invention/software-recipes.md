# Verified software recipes

Use `ia guidance --query "software recipe"` or MCP `search_guidance` to find these sections. Substitute the project's absolute path for `/work/counter`. Each JSON block is a request for `evaluate_requirement_coverage`. The CLI accepts the same request in a file. The [boundary test](https://github.com/Krrish2004/Invent-Anything/blob/main/tests/boundary/cli/softwareRecipes.test.ts) runs both blocks through the CLI and MCP.

## Software recipe for acceptance coverage

```json
{ "workspace": "/work/counter", "review": { "checks": [] } }
```

Run `ia evaluate-requirement-coverage request.json --json > coverage.json` in a CI runner. Preserve its exit status. A passing review needs at least one required row and a current real pass for every required row. Exclusions and approved changes stay visible. A simulated pass, missing matrix or stale checkpoint fails this check. The full matrix determines the verdict even if the response shows one page. The CLI exits nonzero on a failed review. MCP callers must check `review.passed` explicitly. Omitting `review` keeps coverage informational. The `findings` array groups problems by status and gives corrective actions.

For an offline check of the coverage counts, use the [native Rust executable or standalone browser page](../../../native/coverage/README.md). Both accept the same report. They evaluate its summary and trust the supplied counts.

## Software recipe for handoff

```json
{
  "workspace": "/work/counter",
  "review": { "checks": ["complete_build", "resolved_questions"] }
}
```

After the coverage step, check the recorded root phase and every project question, including unlinked questions. Choose either extra check or both in the order desired. Each runs at most once. The recipe accepts only these named steps and runs without executing a test command. Run [file, replay and suite checks](invent-anything-ci.md) separately and assess original acceptance evidence before delivery.

### Journal and replay

Save the JSON report for each run or use `--retain` and keep the receipt. The report records both revisions, the matrix version, steps, verdict and a digest covering the ledger, project records, coverage, archive selection and ordered checks. To replay against the same inputs, replace the original request's `review` object with the saved `review.replay`. A changed digest rejects replay. Keep the original request with the report, including any `bundle_sha256`. To reproduce historical state, retain a [project archive](project-operations.md) and run the initial review against that imported archive. A live digest cannot restore old files.
