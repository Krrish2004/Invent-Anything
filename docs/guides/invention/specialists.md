# Local tool specialists

This checkout adds an experimental, opt-in learning loop for individual tools. The standard IA server still advertises 47 built-ins. Ordinary installation starts no specialist service, downloads no model and captures no demonstrations. The npm 1.1.0 release predates this feature.

The originating Codex or Claude Code session owns the goal, architecture, REA research, review and delivery. It must supply an authenticated integration capable of continuing the same conversation. A standard MCP registration alone cannot perform that integration.

## How one assignment works

1. The host names a registered tool, objective, workspace, requirements and allowed inputs. The coordinator checks the registration, session, tool revision and permissions.
2. Initially the frontier acts. When authorized, a shadow predicts a decision from the same visible state. It gets no execution rights. Only approved observable frontier examples enter learning. A busy worker queues snapshots in memory while the teacher continues. Each view has 30 seconds for waiting and inference combined. The queue holds up to 512 views or 16 MiB. The coordinator discards expired or excess views without changing training credit.
3. IA reserves ten new demonstrations at a time. Training requires a current `train` grant and an idle worker. Qualification can exclude oversized examples and replace them with the next eligible examples. One shared frozen Qwen3.5-4B base loads one tool adapter at a time. Each registration has one active LoRA and can retain earlier revisions for recovery. Only distinct examples in successfully installed lineage count. Nine new examples remain queued. Replay and retries add no credit.
4. At the configured count (default 100), the host routes eligible new assignments to the local specialist first when `local_execution` is granted and the worker is available or finishing a shadow prediction. Queued shadows yield to foreground work. The host executes authorized actions and reviews the result digest. It may send up to two corrections. After both fail, the originating host reconciles outstanding effects and takes over before the original deadline. Worker failure can trigger an earlier handoff. A successful authorized recovery can teach the tool. Training count measures exposure. The frontier remains responsible for quality.
5. On interruption, resume with the same assignment ID. Reconcile uncertain effects against the actual resource before proceeding. Never repeat an action based solely on a lost response. If the originating conversation is unavailable, preserve the assignment for reconnection.

![A tray of ten examples corresponds to one update. Nine installed batches give 90 trained assignments and the tenth reaches the default threshold of 100.](../../media/training.png)

### Example at the threshold

Suppose a mesh inspector has 90 trained assignments and ten more eligible examples. If the update fails, the frontier still leads at 90. A successful retry installs the adapter at 100. Replaying examples from earlier batches adds no credit. If the first local result checks the part dimensions but misses the clearance requirement, the frontier can request the missing measurement. A rollback to the previous adapter restores its count of 90.

## Provision a private Linux installation

Build this checkout with Node.js 24.22.1 and the project npm version. Run the following from its root. Use a dedicated, trusted account with a private home. The example assumes uv, CPython 3.12 and access to the locked wheels. Adapt every example path to the same installation.

```sh
npm ci
npm run build
umask 077
root="$HOME/.local/share/ia-workers"
mkdir -p "$root"
for worker in agent model; do
  uv venv --python 3.12 "$root/$worker"
  uv pip sync --python "$root/$worker/bin/python" --require-hashes --only-binary :all: "specialists/$worker/requirements.lock"
done
```

Follow the [model preparation instructions](../../../specialists/model/README.md) to provision the pinned local checkpoint, verify the source and create its lock. Enrollment with the pinned model requires a CUDA GPU with native BF16 support. The reference target of 24 GiB device memory and 32 GiB host RAM still needs qualification. The workers use local files at runtime.

Provision a persistent, random 32-byte binary key separately from the database, ideally through protected storage. Use absolute, canonical, owner-only files (mode 0600) inside private directories for the key, configuration and requests. Preserve the key across restarts. Losing it prevents access to protected records. Example runtime.json follows.

```json
{
  "enabled": true,
  "agent_python": "/home/operator/.local/share/ia-workers/agent/bin/python",
  "model_python": "/home/operator/.local/share/ia-workers/model/bin/python",
  "base": "/home/operator/models/qwen35-4b",
  "key_file": "/run/user/1000/ia-private/key"
}
```

Start the coordinator in the foreground. Use another terminal under the same account and state directory for administration.

```sh
node scripts/ia.mjs specialist-serve /home/operator/private/runtime.json
```

State lives under `$XDG_STATE_HOME/ia/specialists/v1` or `~/.local/state/ia/specialists/v1`. Keep the path short enough for the Unix socket. Protect the whole directory. Training fields use authenticated encryption. Operational metadata, results, adapter files and evidence references can still contain sensitive information. Processes sharing the account can access its files. Isolate untrusted tool execution separately and filter inputs before capture. Keep credentials, hidden reasoning and unrelated workspace content out of records.

## Enroll one tool

Start with a read-only operation. Save this request in a private file.

```json
{ "action": "describe", "kind": "builtin", "name": "search_guidance" }
```

```sh
node scripts/ia.mjs specialist-admin /home/operator/private/request.json
```

Use the returned revision, a fresh lowercase registration UUID, a real canonical workspace and an expiry in Unix milliseconds. Grant only the permissions you intend. This example authorizes learning from declared fields in one project.

```json
{
  "action": "enroll",
  "grant": {
    "id": "ab95da46-5634-48d5-a123-4b9f25df960b",
    "kind": "builtin",
    "name": "search_guidance",
    "revision": "<revision from describe>",
    "scope": ["/home/operator/project"],
    "operations": ["search_guidance"],
    "data": "declared_fields",
    "effect": "read",
    "permissions": [
      "operate",
      "shadow",
      "capture",
      "train",
      "replay",
      "derived",
      "local_execution"
    ],
    "expires_at": 1893456000000,
    "threshold": 100
  }
}
```

Run the same admin command to preview each change. Inspect the response, then supply the returned approval digest with the unchanged request. A stale plan requires a new preview. Enrollment initializes the adapter and requires a working model.

```sh
node scripts/ia.mjs specialist-admin /home/operator/private/request.json --apply "$approval"
```

## Connect the supervising session

Implement the [host callbacks](../../../specialists/agent/README.md) in a trusted host integration. Bind identity to the current conversation and enforce resource permissions at execution. The host owns capture, frontier decisions, execution receipts, reconciliation, review and resumption. For external tools the host must also verify the external revision. Only assert capabilities the integration actually provides.

```json
{
  "action": "connect",
  "session": {
    "connector": "codex",
    "conversation": "<authenticated conversation ID>",
    "workspace": "/home/operator/project",
    "registration": "ab95da46-5634-48d5-a123-4b9f25df960b",
    "expires_at": 1893455900000,
    "capabilities": {
      "bound_session": true,
      "teacher_events": true,
      "review": true,
      "continuation": true,
      "takeover": true
    }
  }
}
```

For Claude Code use `claude-code`. Preview and apply as above. Set `IA_SPECIALIST_SESSION_FILE` to the returned `session_file` only in the trusted session process before launching IA MCP. Keep it out of prompts, project configuration and version control. The session adds five controls to the same server.

| Control             | Purpose                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `specialist_assign` | Start work with the registration UUID in `tool`, a stable assignment ID and explicit requirements. |
| `specialist_step`   | Record a decision, receipt, reconciliation or transition with the current epoch and version.       |
| `specialist_review` | Bind acceptance or corrections to the exact result.                                                |
| `specialist_status` | Retrieve progress for resumption.                                                                  |
| `specialist_cancel` | Stop further work and preserve unresolved effects for reconciliation.                              |

Use the [assignment schemas](https://github.com/Krrish2004/Invent-Anything/blob/main/src/application/invention/specialists/AssignmentContracts.ts) for exact fields. The five assignment commands require `IA_SPECIALIST_SESSION_FILE` and use hyphens, for example `ia specialist-status /home/operator/private/status.json`. Supply one argument containing inline JSON, a path to a JSON file or `-` for standard input. The separate `specialist-admin` and `specialist-serve` commands use the private files described above. Reuse a request ID only for the same logical request.

## Operate and recover

Use `{"action":"status","id":"<registration UUID>"}` to inspect progress. The [administrative schemas](https://github.com/Krrish2004/Invent-Anything/blob/main/src/invention/specialists/Policy.ts) define threshold changes, rollback, resume, revocation, export and import. Preview changes before applying. Keep learned exports within approved destinations. Import cannot grant new local training credit. For an emergency stop, revoke access, stop the coordinator and reconcile any outstanding effects in the host before resuming. Stopping the process alone leaves grants and data on disk.

GEPA instruction changes require separate permissions and human operation. An eligible job can compare up to three frontier proposals with the baseline on authorized past decisions. Record reflection usage, review the recommendation and explicitly approve or reject it. The worker uses GEPA evaluation batches. It does not autonomously contact a frontier provider. Instruction comparisons never gate the training count.

The operator uses three requests. Each follows the same preview and apply procedure.

1. Request `gepa` with the registration `id`. This needs `gepa`, `replay`, `derived` and `disclose`. Eligibility is checked every five successful batches and requires three distinct assignments with a matching correction category. Handle the returned observations as sensitive. Use the returned job within five minutes.
2. Request `compare` with `id`, `job` and an `evaluation` such as `{"reflection":{"calls":1,"tokens":750},"candidates":["Check the requested fields before returning."]}`. Supply actual usage. The budget is two calls and 8,192 tokens. Up to 15 observations are replayed against the baseline and proposed instructions.
3. When a recommendation exists, submit `approve` with `id`, `job` and `recommendation` set to the reviewed digest or null to decline. A comparison without a recommendation closes the job.

Check `status` metrics for `shadow_completed`, `shadow_expired`, `shadow_overflow`, `shadow_cancelled` and `shadow_dropped`. Expiry includes the session and grant limits. Overflow means the queue could not admit another view. A dropped view can indicate invalidated permissions, projection failure or an unavailable worker. The coordinator never persists the queue. An idle training check may defer for 15 seconds while a burst drains.

## Verification scope

Run `npm run test:specialists` and `npm run test:specialists:python` from source. The integration tests use simulated host callbacks and model responses. Two additional checks exercise installed frameworks on synthetic inputs.

```sh
"$root/agent/bin/python" -I -B specialists/agent/tests/qualify_frameworks.py
"$root/model/bin/python" -I -B specialists/model/tests/qualify_tiny.py
```

The optional [offline CUDA check](../../../specialists/model/README.md#exercise-the-offline-cuda-loader) uses a real Qwen processor with a randomly initialized checkpoint. It covers the loader and switch to training that the miniature CPU fixture bypasses. Re-sync existing worker environments from the lock after updating. The processor needs torchvision even for text-only initialization.

The first checks NOOA prediction, DSPy example projection and GEPA scoring. The second trains a randomly initialized miniature Qwen model on CPU, checks frozen weights, switches adapters and reloads the result. Neither establishes 4B GPU throughput, real-world token savings, live vendor reconnection or safe confinement of arbitrary tools. Start with a controlled read-only pilot. The [design and acceptance plan](https://github.com/Krrish2004/Invent-Anything/blob/main/Future-Work/README.md) covers the wider rollout.
