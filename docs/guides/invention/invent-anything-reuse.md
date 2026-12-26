# Invent Anything: reuse before build

Reuse software when its behavior fits the node's requirements. IA can list prior-art candidates, record existing software as an external leaf, and validate its pin. The harness checks feature fit, license and integration behavior, then directs the work needed around the dependency. Use [Tool Creator](tool-creator.md) for reusable agent tools and the [main workflow](invent-anything.md) for product builds.

## Existing-software leaves

A `buildable` decision may carry `existing: { source, license? }`. The node is
then pinned, not built: it has no files and no tests, and its `estimated_loc`
is 1. `source` is one of four kinds:

| `kind`    | Fields                                                            | Pinned by                                                            |
| --------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| `package` | `ecosystem`, `name`, `version`                                    | the lockfile or manifest, or `dpkg` and `rpm` for system packages    |
| `git`     | `url`, `rev` (40 hex characters), optional `path`                 | the HEAD of the checkout at `path` (the workspace itself if omitted) |
| `tool`    | `name`, `version_command` (an argument list, no shell), `version` | running the version command; it must exit 0 and print `version`      |
| `image`   | `ref`, `digest` (`sha256:` and 64 hex characters)                 | the local image id, asked of docker and then podman                  |

Package ecosystems are `npm`, `pypi`, `crates`, `go`, `maven`, `apt` and
`dnf`. The lockfiles are `package-lock.json`, `poetry.lock` or
`requirements.txt`, `Cargo.lock`, `go.sum` and `pom.xml`.

```sh
ia decide-invention-node '{"workspace":"/work/app","node_id":"1.1","decision":{"kind":"buildable","interface":"import { z } from \"zod\"","approach":"Use zod as is for schema validation.","test_plan":"None: the package is pinned, not built.","estimated_loc":1,"depends_on":[],"existing":{"source":{"kind":"package","ecosystem":"npm","name":"zod","version":"4.1.0"},"license":"MIT"}}}' --json
```

Submit it with `files: []`. IA looks the pin up and records it; it runs no
test, so `require_red` and the mutation check do not apply.

```sh
ia submit-invention-build '{"workspace":"/work/app","node_id":"1.1","files":[]}' --json
```

An existing leaf refuses `files`, `test_files` and `edited_files`. When the pin
is not found (the package is not in the lockfile at that version, the checkout
is at another commit, the command prints another version, the image digest
differs) the submit is refused with `existing_missing` and the ledger does not
change. Use `atomic_fact` for a fact that needs no pin, such as a standard.

### Pins and staleness

The build records `pin: { digest, detail }`. The pin digest is the node's
interface digest, so a dependent rebuilds only when the pin changes, not when
you merely re-submit. Each time IA checks stale nodes (`--verify-files`,
`verify-invention`, `reverify-invention`), it re-reads every pin. A different
or missing pin makes the leaf `stale`, and its dependents wait. Upgrading zod
therefore marks exactly the nodes that depend on zod. `reverify-invention`
re-pins the leaf and rebuilds the dependents.

Pins run their programs with no shell and a 10 second timeout. `git` reads the
HEAD of the checkout at `path`, which must lie inside the workspace and be the
root of its own checkout. `tool` runs your `version_command` with your
permissions, so choose only commands you would run yourself.

## Prior art

`gather-invention-knowledge` with `"prior_art":true` lists existing software
that may do a node's job, from the node's title and goal. Use it before you
split.

```sh
ia gather-invention-knowledge '{"workspace":"/work/app","node_id":"1.2","prior_art":true}' --json
```

Each entry has a `source`, what it `provides` and `why` it matched. Local
candidates come first: packages the workspace declares, tools on PATH and
installed apt packages. They need no network. Remote registries are searched
only when `.ia/config.json` lists them in `registries` (`npm`, `pypi`,
`crates`, `github`), and only the query words are sent. With no `registries`,
IA never goes online. `prior_art` may be used alone or with a `source`.

A candidate is a suggestion. To use one, decide the node `buildable` with
`existing`; to decline, record why in the decision's `prior_art` text.

## Adopt records external imports

`adopt-invention` records every external import (an npm, PyPI, crates or Go
package your files use) as a pinned existing leaf. On a bootstrap, the tree
gets an "Existing software" subtree at `1.1`, ahead of the source files at
`1.2`, with one leaf per package at its declared version. Each file leaf lists
the packages it imports in `depends_on`; a leaf that would need more than 64
dependencies depends on whole subtrees instead (the dependency compression of
the layout). Preview first:

```sh
ia adopt-invention '{"workspace":"/work/app","files":["src/a.ts","src/b.ts"]}' --json
```

The result carries `bill_of_materials`. See the
[growth guide](invent-anything-growth.md) for the rest of adopt.

## Bill of materials

`inspect-invention <workspace> --view bom` returns `bill_of_materials`: each
existing leaf's kind, name or url, version or rev, license, and the nodes that
depend on it. The `plan`, `report` and `html` views carry the same table.

```sh
ia inspect-invention /work/app --view bom
```

## Example: an OS where IA builds only the glue

Most of a small OS image is software somebody else maintains. Record
that, and build only what is yours: the configuration, the installer script
and the test that boots the result.

```sh
ia start-invention '{"workspace":"/work/os","name":"edge-os","goal":"A bootable x86_64 image that runs one service."}' --json
```

Split the root into the base and the glue, and the base into the kernel and
the userland. Then decide the leaves:

```sh
# The kernel, as a whole project at a vendored revision.
ia decide-invention-node '{"workspace":"/work/os","node_id":"1.1.1","decision":{"kind":"buildable","interface":"vmlinuz for x86_64, built from vendor/linux","approach":"Vendor the Linux tree at a fixed commit.","test_plan":"None: the checkout is pinned, not built.","estimated_loc":1,"depends_on":[],"existing":{"source":{"kind":"git","url":"https://github.com/torvalds/linux","rev":"0123456789abcdef0123456789abcdef01234567","path":"vendor/linux"},"license":"GPL-2.0"}}}' --json

# A system package.
ia decide-invention-node '{"workspace":"/work/os","node_id":"1.1.2","decision":{"kind":"buildable","interface":"/usr/bin/busybox","approach":"Use the distribution package.","test_plan":"None: the package is pinned, not built.","estimated_loc":1,"depends_on":[],"existing":{"source":{"kind":"package","ecosystem":"apt","name":"busybox-static","version":"1:1.36.1-6ubuntu3"},"license":"GPL-2.0"}}}' --json

# A tool on PATH, for the boot test.
ia decide-invention-node '{"workspace":"/work/os","node_id":"1.2.1","decision":{"kind":"buildable","interface":"qemu-system-x86_64","approach":"Boot the image under QEMU.","test_plan":"None: the tool is pinned, not built.","estimated_loc":1,"depends_on":[],"existing":{"source":{"kind":"tool","name":"qemu-system-x86_64","version_command":["qemu-system-x86_64","--version"],"version":"8.2.2"}}}}' --json
```

Pin all three the same way, with `files: []`. The glue is ordinary leaves that
depend on them and are built and tested as usual:

```sh
ia decide-invention-node '{"workspace":"/work/os","node_id":"1.2.2","decision":{"kind":"buildable","interface":"scripts/mkimage.sh <out>","approach":"Assemble the kernel and busybox into an initramfs and write the disk image.","test_plan":"Writes an image; fails on a missing input; is repeatable.","estimated_loc":60,"depends_on":["1.1.1","1.1.2"],"files":["scripts/mkimage.sh"]}}' --json
```

`inspect-invention /work/os --view bom` then lists the kernel at its commit,
busybox at its version and QEMU at its version. To move to a new kernel, check
out the new commit, reopen `1.1.1` and decide it again with the new `rev`; the
leaf is pinned again and only the nodes that depend on it rebuild.

## Dispatch: IA runs the builders

`dispatch-invention` (MCP `dispatch_invention`) hands the leaves that are ready
to a builder command you configured, then submits what it wrote. Configure it:

```sh
ia configure-invention '{"workspace":"/work/os","apply":true,"builder":{"command":["my-builder","--brief"],"concurrency":2,"timeout_ms":600000,"attempts":2}}' --json
```

`builder` takes `command` (an argument list), `concurrency` 1 to 3 (default 1),
`timeout_ms` (1000 to 3600000, default 600000) and `attempts` 1 to 3 (default
2). `configure-invention` merges the fields you give into the existing config
and keeps the rest. Without a builder the dispatch is refused.

Dispatch previews by default. An applied dispatch in an architecture-first workspace requires a ready architecture and any tool prerequisites declared for the workspace. With `apply: true`, for each ready leaf IA:

1. claims the node;
2. writes its brief to `.ia/briefs/<id>.md`;
3. runs `command` with the brief path appended, in the workspace, with no shell;
4. submits the build with the decision's planned files and the tests IA
   resolves;
5. on a failure or refusal, appends the reason to the brief and runs again, up
   to `attempts`;
6. releases the claim.

```sh
ia dispatch-invention '{"workspace":"/work/os"}' --json
ia dispatch-invention '{"workspace":"/work/os","apply":true,"limit":10}' --json
ia dispatch-invention '{"workspace":"/work/os","apply":true,"node_ids":["1.2.2"]}' --json
```

`limit` (1 to 500, default 50) caps one call; `node_ids` restricts it. The
result lists `dispatched: [{ node_id, attempts, passed, reason? }]`. Existing
leaves are pinned without running the builder. A leaf with no planned files is
refused before any builder run.

The builder runs with your permissions and is not a sandbox: configure only a
command you would run yourself.

### Test-first briefs

A leaf for which IA finds no tests gets a test-first brief. It tells the
builder to write the colocated test first, from the interface and test plan,
and dispatch submits the build with `require_red`. The test command must
finish with a nonzero exit code against empty stubs. A pass gives
`tests_not_red`. A timeout, cancellation, runner error or missing exit code
stops the build before the real test run.

## Batched test runs

By default each leaf starts its own test process. With a `batch` in the test
runner, a `reverify-invention` round takes up to 24 ready leaves (not just
`concurrency`) and runs one command for all their test files, reading each
file's outcome from a report. Anything that still needs its own process (a
leaf the report lacks, an exclusive command, a red check) runs at most
`concurrency` at a time:

```sh
ia configure-invention '{"workspace":"/work/os","apply":true,"test_runner":{"command":["npx","vitest","run"],"batch":{"args":["--reporter=json","--outputFile={report}"],"format":"vitest-json"}}}' --json
```

`{report}` stands for a temporary file. `format` is `vitest-json`,
`jest-json` or `junit`. `batch.command`, when given, replaces the runner
command for the batched run only: use it when the per-leaf `command` is a
wrapper script that cannot take report flags (single leaves keep the fast
wrapper, rounds use the direct runner). Each leaf is decided by its own tests, and its recorded
build keeps its own resolved command, with `batched: true`. A missing or
unreadable report, or a failed or timed-out batch, falls back to one command
per leaf. The batch runs once, before the first round, for every pending
leaf: nothing changes the workspace during reverify, so outcomes do not depend
on build order. Leaves whose commands are `exclusive` share one combined run
that needs no report; if it fails, each runs alone. The red and mutation
checks stay per leaf.

## Previews tell the truth

The previews of `adopt-invention`, `extend-invention-tree`,
`propose-invention-tree` (without `apply`) and `tidy-invention-tree` apply every
command they would commit to an in-memory ledger, validate it and resolve each
new leaf's tests. They return `would_refuse: [{ node_id, reason }]`, the
refusal each node would meet on apply. An apply after a clean preview of the
same input (`would_refuse: []`) fails only on what changed in between.

## Limits

Pins confirm the recorded identity of external software. The harness still evaluates its behavior, license and security for the project's use. Prior-art search ranks textual matches, so review each candidate. Builder and tool-pin commands run with your permissions. The C import audit recognizes quoted includes in C source and headers.
