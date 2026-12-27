"""Offline checkpoint identity and immutable adapter releases."""

import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile

MODEL = "Qwen/Qwen3.5-4B"
REVISION = "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a"
LOCK = "ia-base-lock.json"
INDEX = "model.safetensors.index.json"
UPSTREAM = {
    "model.safetensors-00001-of-00002.safetensors": "26a93f066e1916adb13453dae5a0c707c0fbc71299ed98779571a907b8e74c61",
    "model.safetensors-00002-of-00002.safetensors": "cb544bd9bfae93dc59b0f22b292f5933573854a7f9b97835c67060d7d910e188",
    "tokenizer.json": "5f9e4d4901a92b997e463c1f46055088b6cca5ca61a6522d1b9f64c4bb81cb42",
}
REQUIRED = {
    "config.json",
    INDEX,
    "tokenizer_config.json",
    "preprocessor_config.json",
    *UPSTREAM,
}
OPTIONAL = {
    ".gitattributes",
    "LICENSE",
    "README.md",
    "added_tokens.json",
    "chat_template.jinja",
    "generation_config.json",
    "merges.txt",
    "processor_config.json",
    "special_tokens_map.json",
    "video_preprocessor_config.json",
    "vocab.json",
}
HEX = re.compile(r"[0-9a-f]{64}")
TOOL = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
ARTIFACT = "adapter.safetensors"
STAGE_MARKER = ".ia-stage-owner.json"
OWNER_LOCK = ".ia-model-owner.lock"
MAX_ADAPTER_BYTES = 256 * 1024**2
RECIPE = "qwen35-4b-bf16-r16-a32-v1"
DEFAULT_INSTRUCTION = "Use the observable state to choose the next permitted operation or report the finished result."


class WorkerError(Exception):
    """A short, deliberate error safe to send to the controller."""


def require(condition, message):
    if not condition:
        raise WorkerError(message)


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "Duplicate JSON key.")
        result[key] = value
    return result


def _reject_constant(_value):
    raise WorkerError("JSON requires finite numbers.")


def json_parse(data):
    try:
        parsed = json.loads(
            data, object_pairs_hook=_unique_object, parse_constant=_reject_constant
        )
        json_bytes(
            parsed
        )  # Also rejects exponent overflow and invalid Unicode scalars.
        return parsed
    except (ValueError, RecursionError) as error:
        raise WorkerError("Invalid JSON.") from error


def json_bytes(value):
    return json.dumps(
        value,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
        allow_nan=False,
    ).encode("utf-8")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def is_digest(value):
    return isinstance(value, str) and HEX.fullmatch(value) is not None


def is_tool(value):
    return isinstance(value, str) and TOOL.fullmatch(value) is not None


def plain_dir(path):
    return path.is_dir() and not path.is_symlink()


def plain_file(path):
    return path.is_file() and not path.is_symlink()


def read_small(path, limit):
    require(plain_file(path), "Expected a regular local file.")
    with path.open("rb") as file:
        data = file.read(limit + 1)
    require(len(data) <= limit, "Local metadata exceeds the size limit.")
    return data


def hash_file(path, limit):
    require(plain_file(path), "Expected a regular local file.")
    require(path.stat().st_size <= limit, "Local artifact exceeds the size limit.")
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def _base_inventory(base):
    require(plain_dir(base), "Expected a local checkpoint directory.")
    files = {path.name for path in base.iterdir() if path.name != LOCK}
    require(REQUIRED <= files, "Checkpoint file inventory is incomplete.")
    require(files <= REQUIRED | OPTIONAL, "Unexpected checkpoint file.")
    return files


def _base_digest(base, name):
    limit = 8 * 1024**3 if name.endswith(".safetensors") else 64 * 1024**2
    actual = hash_file(base / name, limit)
    require(
        name not in UPSTREAM or actual == UPSTREAM[name],
        "Checkpoint does not match the pinned upstream digest.",
    )
    return actual


def make_base_lock(base):
    names = _base_inventory(base)
    require(not os.path.lexists(base / LOCK), "Checkpoint lock already exists.")
    files = {name: _base_digest(base, name) for name in sorted(names)}
    lock = {"version": 1, "model": MODEL, "revision": REVISION, "files": files}
    # A hard link publishes the completed lock without replacing an existing lock.
    fd, temporary = tempfile.mkstemp(prefix=".ia-base-lock-", dir=base)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(json_bytes(lock) + b"\n")
            file.flush()
            os.fsync(file.fileno())
        os.link(temporary, base / LOCK)
        sync_dir(base)
    finally:
        os.unlink(temporary)
    return digest(json_bytes(lock))


def verify_base(base):
    names = _base_inventory(base)
    lock = json_parse(read_small(base / LOCK, 16 * 1024))
    require(
        type(lock) is dict and set(lock) == {"version", "model", "revision", "files"},
        "Invalid checkpoint lock.",
    )
    require(
        type(lock["version"]) is int
        and lock["version"] == 1
        and lock["model"] == MODEL
        and lock["revision"] == REVISION,
        "Checkpoint lock identity does not match the reference baseline.",
    )
    files = lock["files"]
    require(
        type(files) is dict
        and set(files) == names
        and all(is_digest(value) for value in files.values()),
        "Checkpoint lock does not cover every local file.",
    )
    for name in sorted(names):
        require(
            _base_digest(base, name) == files[name],
            "Checkpoint file does not match its lock digest.",
        )
    return digest(json_bytes(lock))


def projection_targets(index):
    try:
        weights = index["weight_map"]
    except (KeyError, TypeError) as error:
        raise WorkerError("Invalid checkpoint weight index.") from error
    shards = {name for name in UPSTREAM if name.endswith(".safetensors")}
    require(
        type(weights) is dict
        and all(type(shard) is str for shard in weights.values())
        and set(weights.values()) == shards,
        "Checkpoint index names unexpected weight shards.",
    )
    full = (
        "self_attn.q_proj",
        "self_attn.k_proj",
        "self_attn.v_proj",
        "self_attn.o_proj",
    )
    linear = ("linear_attn.in_proj_qkv", "linear_attn.out_proj")
    mlp = ("mlp.gate_proj", "mlp.up_proj", "mlp.down_proj")
    targets = []
    full_count = 0
    for layer in range(32):
        prefix = f"model.language_model.layers.{layer}."
        has_full = any(prefix + name + ".weight" in weights for name in full)
        attention = full if has_full else linear
        alternate = linear if has_full else full
        require(
            not any(prefix + name + ".weight" in weights for name in alternate),
            "Mixed attention projections in one layer.",
        )
        selected = [prefix + name for name in (*attention, *mlp)]
        require(
            all(name + ".weight" in weights for name in selected),
            "Required decoder projection is missing.",
        )
        targets.extend(selected)
        full_count += has_full
    require(
        full_count == 8 and len(targets) == 176, "Unexpected decoder projection layout."
    )
    return tuple(targets)


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def own_adapter_root(root):
    info = root.lstat()
    require(
        stat.S_ISDIR(info.st_mode)
        and info.st_uid == os.getuid()
        and not info.st_mode & 0o077,
        "Expected an owner-only adapter root.",
    )
    fd = os.open(
        root / OWNER_LOCK, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600
    )
    try:
        info = os.fstat(fd)
        require(
            stat.S_ISREG(info.st_mode)
            and info.st_nlink == 1
            and info.st_uid == os.getuid()
            and not info.st_mode & 0o077,
            "Invalid model owner file.",
        )
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise WorkerError(
                "An existing model worker still owns the adapter root."
            ) from error
    except BaseException:
        os.close(fd)
        raise
    # The model process holds this descriptor until kernel exit and never unlinks the file.
    return fd


class Releases:
    def __init__(self, root, base_id):
        self.root = root
        self.base_id = base_id

    def _tool_dir(self, tool):
        require(is_tool(tool), "Invalid tool identity.")
        require(plain_dir(self.root), "Expected an owned adapter directory.")
        path = self.root / tool
        require(not os.path.lexists(path) or plain_dir(path), "Invalid tool directory.")
        return path

    def read(self, tool, compat, release):
        require(is_digest(release), "Invalid release digest.")
        directory = self._tool_dir(tool) / release
        require(
            plain_dir(directory)
            and {path.name for path in directory.iterdir()}
            == {"manifest.json", ARTIFACT},
            "Incomplete or missing adapter release.",
        )
        data = read_small(directory / "manifest.json", 16 * 1024)
        require(digest(data) == release, "Adapter manifest digest mismatch.")
        manifest = json_parse(data)
        require(
            type(manifest) is dict
            and set(manifest)
            == {
                "version",
                "recipe",
                "base",
                "tool",
                "compat",
                "parent",
                "instruction",
                "adapter_sha256",
            }
            and type(manifest["version"]) is int
            and manifest["version"] == 1
            and manifest.get("recipe") == RECIPE
            and manifest.get("tool") == tool
            and manifest.get("compat") == compat
            and is_digest(manifest.get("base"))
            and (self.base_id is None or manifest["base"] == self.base_id),
            "Adapter release identity does not match the request.",
        )
        require(
            (manifest["parent"] is None or is_digest(manifest["parent"]))
            and is_digest(manifest["adapter_sha256"]),
            "Invalid adapter provenance.",
        )
        instruction = manifest.get("instruction")
        require(valid_instruction(instruction), "Invalid adapter instruction.")
        artifact = directory / ARTIFACT
        require(
            hash_file(artifact, MAX_ADAPTER_BYTES) == manifest.get("adapter_sha256"),
            "Adapter weights digest mismatch.",
        )
        return artifact, instruction

    def reap(self, tool, compat, known):
        directory = self._tool_dir(tool)
        if not directory.exists():
            return 0
        stage_identity = self._stage_identity(tool, compat)
        removed = 0
        for path in sorted(directory.iterdir()):
            if not plain_dir(path) or path.name in known:
                continue
            try:
                if path.name.startswith(".stage-"):
                    marker = read_small(path / STAGE_MARKER, 1024)
                    if marker != stage_identity:
                        continue
                elif is_digest(path.name):
                    # Cleanup may run before the model loads or after its lock changes.
                    self.read(tool, compat, path.name)
                else:
                    continue
            except WorkerError:
                continue
            shutil.rmtree(path)
            removed += 1
        if removed:
            sync_dir(directory)
        return removed

    @staticmethod
    def _stage_identity(tool, compat):
        return json_bytes(
            {"version": 1, "recipe": RECIPE, "tool": tool, "compat": compat}
        )

    def publish(
        self, tool, compat, parent, instruction, write_adapter, validate_adapter
    ):
        require(
            is_digest(self.base_id)
            and is_digest(compat)
            and (parent is None or is_digest(parent)),
            "Invalid release provenance.",
        )
        require(valid_instruction(instruction), "Invalid adapter instruction.")
        tool_dir = self._tool_dir(tool)
        tool_dir.mkdir(mode=0o700, exist_ok=True)
        sync_dir(self.root)
        with tempfile.TemporaryDirectory(prefix=".stage-", dir=tool_dir) as stage:
            stage_dir = Path(stage)
            with (stage_dir / STAGE_MARKER).open("xb") as marker:
                marker.write(self._stage_identity(tool, compat))
                marker.flush()
                os.fsync(marker.fileno())
            sync_dir(stage_dir)
            sync_dir(tool_dir)
            directory = stage_dir / "payload"
            directory.mkdir(mode=0o700)
            artifact = directory / ARTIFACT
            write_adapter(artifact)
            adapter_hash = hash_file(artifact, MAX_ADAPTER_BYTES)
            validate_adapter(artifact)
            with artifact.open("rb") as file:
                os.fsync(file.fileno())
            data = json_bytes(
                {
                    "version": 1,
                    "recipe": RECIPE,
                    "base": self.base_id,
                    "tool": tool,
                    "compat": compat,
                    "parent": parent,
                    "instruction": instruction,
                    "adapter_sha256": adapter_hash,
                }
            )
            release = digest(data)
            with (directory / "manifest.json").open("xb") as file:
                file.write(data)
                file.flush()
                os.fsync(file.fileno())
            sync_dir(directory)
            destination = tool_dir / release
            if not os.path.lexists(destination):
                # A concurrent successful release is nonempty and cannot be replaced by POSIX rename.
                try:
                    directory.rename(destination)
                except FileExistsError:
                    pass
                except OSError:
                    if not plain_dir(destination):
                        raise
                sync_dir(stage_dir)
                sync_dir(tool_dir)
            self.read(tool, compat, release)
        return release


def valid_instruction(value):
    return (
        isinstance(value, str)
        and bool(value.strip())
        and len(value.encode("utf-8")) <= 8192
    )


def copy_adapter(source):
    def write(destination):
        # Release files are verified immediately before this copy and after publication.
        shutil.copyfile(source, destination)

    return write
