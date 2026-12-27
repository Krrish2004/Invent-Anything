# Local release qualification

IA packages the CLI, MCP server, setup and host registration scripts, product guides, plugins, skill, and applicable notices. npm already carries `ia-agents@1.1.0`. The optional specialist runtime in this checkout is unreleased. Qualification runs on the maintainer's machine. Publishing and tagging are separate release steps.

## Prepare the candidate

Use the Node and npm versions declared in `.nvmrc` and `package.json`. Before publishing a new release, update the package and lockfile to a new version together. Update the same version in `server.json`, the three plugin manifests and the Invent Anything skill frontmatter, then regenerate and check the runtime constants.

```sh
npm run metadata:generate
npm run metadata:check
npm run docs:check
npm run verify:dependencies
npm run check:fast
npm test
```

The package allowlist in `package.json` owns archive contents. Build the Windows addon only for an authorized Windows package and verify its artifact manifest on that platform. Record which platforms and real providers were exercised. [Contributing](../../CONTRIBUTING.md)

## Inspect and start the tarball

```sh
npm run verify:package
npm run verify:package:smoke
```

The first command inspects the npm pack file list. The second creates a real tarball, installs it with production dependencies in an isolated temporary prefix, and checks both CLI aliases, guided workflow discovery and MCP startup against the candidate version. It defaults to the local npm cache. If dependencies are missing from the cache, qualification can fetch them using `npm run verify:package:smoke -- --online`. Run the smoke check from a freshly built checkout. Keep the shipping package private until publication approval.

Record the tarball version, file inventory, platform, test results, npm install outcome, MCP startup and any provider gaps next to the release notes. Use the [tool workflow verification guide](../architecture/README.md) for a real IA and REA integration check. Package dependencies retain their own licenses. [Notices](../../THIRD_PARTY_NOTICES.md)

## Qualify the optional specialist runtime

The package inventory checks for the compiled coordinator and host connector, worker sources and dependency locks. The isolated install smoke starts the default MCP server and checks its 47 built-in tools, nine guided prompts and seven resource templates.

Run the source tests on Linux using the pinned Node and npm toolchain and CPython 3.12.

```sh
npm run test:specialists
npm run test:specialists:python
```

Use the [operator guide](../guides/invention/specialists.md#verification-scope) to install the locked worker dependencies and run the synthetic NOOA, DSPy and GEPA checks and the miniature Qwen CPU training and adapter reload. Run the [offline CUDA loader check](../../specialists/model/README.md#exercise-the-offline-cuda-loader) with a clean model environment and the pinned processor files. Record these results separately from the default package smoke. Full Qwen3.5-4B execution on the target CUDA host, live Codex and Claude Code continuation, and production token savings require separate qualification.

## Check the catalog and repeat builds

After compiling, run `npm run catalog:record` to retrieve the full MCP catalog through stdio. It checks every advertised input and output schema and the canonical error schema, then saves the result under `.cache/tool-catalog.json`. Use it when reviewing changes to tools, discovery or schema presentation.

`npm run build:cached` checks the current source, build settings, lockfile and compiled tree before reusing the previous successful build. A changed input or output triggers the regular build. Use one compilation process per checkout.

`npm run audit:duplicates` and `npm run audit:dead-code` are opt-in reports. Put jscpd and Knip on PATH to run them. Check every finding against public entries, dynamic registration and fixtures before removing code. A finding in either report does not change the package's build status.

## Produce a target-host archive

On Windows x64, build the native addon with `npm run build:windows-native` and run `npm run package:windows`. On a Termux host running the supported Node.js and npm versions, run `npm run package:termux`. Both commands require a fresh IA build, run the local install smoke and retain a platform-labeled npm archive and SHA-256 file under `.cache/release/`. The resulting archive is installed with npm on the target host and uses that host's Node.js runtime. Run and report qualification on the relevant platform before distributing it.

## Build the documentation site

Use MkDocs to generate static HTML from the checked-in documentation. Run `npm run docs:build` to write the site to `.cache/docs-site`. Review it with `mkdocs serve` before publishing through your chosen host.

## Exercise the engineering harness

With a fresh build, run these checks from the repository root.

| Command                                                                         | Evidence produced                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run fixture:project -- 512`                                                | Writes a temporary synthetic SRS with 512 rows, builds a requirement ledger, exports an archive and checks a preview import. The result prints the workspace for inspection and cleanup.                          |
| `npm run test:mutations`                                                        | Runs project record tests on a temporary source copy. Checks that removing revision validation, reversing a metric delta and skipping an archive integrity check each fail the expected test.                     |
| `npm run benchmark:catalog`                                                     | Compares the same guidance query and section read with full and progressive discovery. Includes listing pages, activation, refresh and warm calls. Add `-- --warm-relist` for clients that refresh on every turn. |
| `node scripts/verify-tool-automation.mjs /absolute/path/to/rea/scripts/rea.mjs` | Runs both MCP servers with scripted agent answers and real compilation. Requires a built REA checkout and Rust.                                                                                                   |

Keep the benchmark JSON with the run conditions. Token counts are estimates. GNU time reports server CPU and peak RSS where available. These measurements exclude model inference and do not predict a whole project's cost.

## Rebuild the figures

Use a source checkout for this step. The npm archive includes the rendered figures only. Install Sculta, librsvg (including `rsvg-convert`), Inter and DejaVu Sans Mono. Run `bash docs/media/source/render.sh` from the repository root. The script renders nine separate scenes in strict mode and adds captions for the README and guides. It writes `hero.png`, `installation.png`, `workflow.png`, `discovery.png`, `specialists.png` and `training.png` under `docs/media/`.

The discovery chart uses the [recorded benchmark](engineering-status.md#guidance-lookup-benchmark). If you update those measurements, change both labels and scale the progressive bar against the full-catalog value before rendering again. The Pulse media uses selected output from a real CLI run with a synthetic reference. To reproduce the two stills, GIF and 23-second silent MP4, build IA and REA first. Use Python 3.10 or later, FFmpeg with libx264, librsvg and the same fonts.

```sh
python3 -B docs/media/source/render-pulse.py --rea-entry ../rea/scripts/rea.mjs
```

The capture uses a temporary workspace, analyzes the sample with REA and exercises the IA build and verification steps. The presentation abbreviates the evidence ID. No frontier or specialist session is simulated in the recording.
