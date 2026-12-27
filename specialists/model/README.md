# IA specialist model worker

This optional Linux worker runs local predictions and supervised LoRA updates for a controller that authorizes the inputs. It keeps one frozen Qwen3.5-4B base resident and replaces the full adapter slot when it changes tools or revisions. The controller owns grants, batching, lineage, deadlines, cancellation, tool execution and release activation. The worker returns proposals and immutable adapter candidates.

## Provision offline

Use a separate CPython 3.12 environment with the direct dependencies pinned in [pyproject.toml](pyproject.toml). The reference target is one BF16-capable CUDA device with 24 GiB of device memory and 32 GiB of host RAM. Provision the CUDA-compatible wheels and their locked transitive dependencies separately. IA's ordinary setup does not provision the model environment. These pins and this hardware budget still require end-to-end qualification.

Place regular files from `Qwen/Qwen3.5-4B` revision `851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a` in a controller-owned local directory. If the source library uses symlinks into a cache, copy the pinned files into the dedicated directory. Keep the directory separate from the private adapter root, with no nested paths or symlinks. Confirm the configuration and processor files come from the same revision before locking them. [Pinned model revision](https://huggingface.co/Qwen/Qwen3.5-4B/tree/851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a).

```sh
/path/to/venv/bin/python -I -u specialists/model/worker.py \
  --base /absolute/path/to/local-checkpoint --prepare-lock
```

The offline command checks the upstream digests of both weight shards and `tokenizer.json`. It hashes every local checkpoint file into `ia-base-lock.json` and prints the canonical lock digest. It refuses to replace a previous lock. Auxiliary files are anchored by this operator-created lock. Keep that lock with the trusted checkpoint. The worker rechecks the complete inventory on its first valid request, then loads locally with safetensors and remote code disabled. Startup rejects incompatible dependencies or model files.

## Supervise the process

Create the private adapter root in advance. Pass an absolute script path when the supervisor uses a separate working directory.

```sh
/path/to/venv/bin/python -I -u /absolute/path/to/specialists/model/worker.py \
  --base /absolute/path/to/local-checkpoint --root /absolute/path/to/private-adapters
```

Send one UTF-8 JSON object per newline and read one reply per request. Requests use protocol `version` 1, a nonempty `id` of at most 128 UTF-8 bytes, a lowercase UUID `tool` and lowercase SHA-256 `compat` identifying that tool's compatibility contract. Frames including the newline can be at most 32 MiB. Oversized or unterminated frames close the protocol. Requests execute serially. The supervisor can terminate the process for cancellation and restart it with the same directories.

| `op`       | Additional fields                                                                           | Result fields                                   |
| ---------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `init`     | Optional `instruction`                                                                      | `release`                                       |
| `predict`  | `release`, `view`                                                                           | `release`, `decision`                           |
| `qualify`  | `release`, one demonstration's `examples`                                                   | `release`, `eligible`                           |
| `train`    | Parent `release`, `examples`                                                                | `release`, `pairs`, `supervised_tokens`, `loss` |
| `verify`   | `release`                                                                                   | `release`                                       |
| `instruct` | Parent `release`, replacement `instruction`                                                 | `release`                                       |
| `compare`  | `release`, `views`, candidate instruction strings in `candidates`                           | `release`, `baseline`, `candidates`             |
| `reap`     | `known`, the controller's retained release digests for this tool and compatibility identity | `removed`                                       |

A release is a lowercase SHA-256 digest. An instruction has at most 8,192 UTF-8 bytes and at least one non-whitespace character. `instruct` copies verified weights and changes the instruction after the controller approves the revision. Replies are `{"id":"request-id","version":1,"ok":true,"result":{...}}` or `{"id":"request-id","version":1,"ok":false,"error":"short message"}`. An undecodable request uses an empty ID. Provider errors return a category without raw model input. Keep the task with the frontier on worker failures.

Predictions and teacher targets use the same strict decision envelope. The controller still checks the operation ID and its argument schema against the current assignment.

```json
{
  "kind": "action",
  "operation": "inspect",
  "arguments": { "section": "summary" }
}
```

```json
{
  "kind": "finish",
  "deliverables": [],
  "checks": [],
  "outstanding": [],
  "evidence_refs": []
}
```

Each training pair is `{"input":<view object>,"target":<decision object>}`. The limit is 640 pairs per request, based on up to 20 demonstrations with up to 32 pairs each. The controller enforces those demonstration boundaries, the batch of ten new demonstrations and the replay policy. Training uses the same prompt renderer as inference and applies loss only to the serialized teacher decision and termination token. There is one seeded epoch with a 4,096-token context and a 512-token target limit, with no truncation. Training returns mean loss per supervised token. This is an integrity signal and supplies no promotion or acceptance score.

`qualify` checks one demonstration of 1–32 pairs against the same renderer, tokenizer and limits as training. A valid pair that exceeds a size limit yields `eligible: false`. Malformed inputs yield a protocol error. Qualification runs without a model forward pass.

`compare` predicts against the installed instruction and up to three proposed instructions for up to 15 views, for at most 60 predictions. Every result includes `id`, `instructions`, `instruction_tokens` and ordered `predictions`. An unusable individual prediction is `null`. The controller owns scoring and instruction approval.

A view can include one authorized inline PNG or JPEG as `images: [{"media_type":"image/png","data_base64":"..."}]`. The worker accepts up to 512 KiB of decoded image data, 1,048,576 pixels, and 2,048 pixels per side. Views use at most 96 KiB of serialized text, and the sequence limit includes image tokens. The controller must confirm image authority before passing a view. Inline bytes are decoded locally. The worker has no URL, file acquisition or tool execution operation.

Completed candidates are staged under `<root>/<tool>` and published to `<root>/<tool>/<release>` after a safetensors load and integrity check. Each release binds its checkpoint lock, compatibility digest, parent, instruction and adapter hash. The adapter file uses exact decoder projection names and contains only LoRA tensors. It is a worker artifact with its own manifest rather than a standalone PEFT distribution. A failed job leaves the prior release intact. Published candidates remain inactive until the controller checks provenance and installs the head.

The worker acquires a nonblocking Linux kernel lock on `.ia-model-owner.lock` in the owner-only adapter root before accepting requests. Keep the owner file in place. The kernel retains the lock until the worker process exits, even if its controller disconnects. `reap` runs under the same lock and needs no loaded checkpoint. It removes only unretained releases with verified worker manifests and artifact digests, or abandoned staging directories with a matching worker ownership marker. Invalid or unclaimed directories remain available for inspection. Supply an exhaustive `known` inventory from the authoritative controller database.

## Run the local tests

```sh
python3.12 -B -m unittest discover -s specialists/model/tests -v
```

Tests exercise the NDJSON boundary, checkpoint locks, typed decisions, mask and image limits, immutable staging, tamper rejection and adapter switching through fixtures. A GPU qualification run with the pinned model, dependencies and authorized sample pairs is needed to establish actual memory use, timing, image preprocessing and Qwen forward and update behavior.

## Exercise the offline CUDA loader

The model lock includes torchvision 0.29.2 for the multimodal processor. Re-sync the model environment after upgrading. IA disables Hub kernels during startup and passes `use_kernels=False` to Transformers. The reference PyTorch operations can emit performance warnings. The worker needs no online kernel cache or shell override.

From a source checkout, use the locked model environment and a local directory containing these seven files from the pinned revision above. The test requires no pretrained weight shards.

- `config.json`, `model.safetensors.index.json`
- `tokenizer.json`, `tokenizer_config.json`, `chat_template.jinja`
- `preprocessor_config.json`, `video_preprocessor_config.json`

```sh
uv pip sync --python "$root/model/bin/python" --require-hashes --only-binary :all: specialists/model/requirements.lock
"$root/model/bin/python" -I -B specialists/model/tests/qualify_offline.py /path/to/processor --width 1664
```

Set `root` to the parent of the model environment. The default width is 256. The larger example needs several GB of free scratch space in `TMPDIR`. The test checks the tokenizer digest and projection names, creates two temporary shards of random weights, then runs the real backend constructor with an empty Hub cache. It trains on ten examples including a PNG, switches adapters, reloads the update and checks the frozen base checksum. The test does not replace the production checkpoint lock or measure pretrained model quality.
