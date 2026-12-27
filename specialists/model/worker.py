"""Optional supervised NDJSON model worker for Invent Anything."""

import argparse
import os
from pathlib import Path
import sys

# The controller starts this file with Python -I. Load only our adjacent implementation modules.
if __name__ == "__main__" and not __package__:
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from ia_model_backend import QwenBackend, decision
from ia_model_storage import (
    DEFAULT_INSTRUCTION,
    Releases,
    WorkerError,
    copy_adapter,
    is_digest,
    is_tool,
    json_bytes,
    json_parse,
    make_base_lock,
    own_adapter_root,
    plain_dir,
    require,
    valid_instruction,
    verify_base,
)

MAX_FRAME = 32 * 1024**2
MAX_PAIRS_PER_DEMO = 32
MAX_PAIRS = 20 * MAX_PAIRS_PER_DEMO
MAX_COMPARE_VIEWS = 15
MAX_COMPARE_CANDIDATES = 3
OPS = {
    "init": (set(), {"instruction"}),
    "predict": ({"release", "view"}, set()),
    "qualify": ({"release", "examples"}, set()),
    "train": ({"release", "examples"}, set()),
    "verify": ({"release"}, set()),
    "instruct": ({"release", "instruction"}, set()),
    "compare": ({"release", "views", "candidates"}, set()),
    "reap": ({"known"}, set()),
}
COMMON = {"id", "version", "op", "tool", "compat"}


def request_id(message):
    value = message.get("id") if type(message) is dict else None
    return value if type(value) is str and 0 < len(value.encode("utf-8")) <= 128 else ""


def valid_request(message):
    require(
        type(message) is dict
        and request_id(message)
        and type(message.get("version")) is int
        and message["version"] == 1,
        "Invalid protocol request envelope.",
    )
    op = message.get("op")
    require(type(op) is str and op in OPS, "Unknown model operation.")
    required, optional = OPS[op]
    require(
        COMMON | required <= set(message) <= COMMON | required | optional,
        "Unexpected or missing operation fields.",
    )
    require(
        is_tool(message["tool"]) and is_digest(message["compat"]),
        "Invalid tool or compatibility identity.",
    )
    if "release" in required:
        require(is_digest(message["release"]), "Invalid release digest.")
    if "instruction" in message:
        require(
            valid_instruction(message["instruction"]), "Invalid specialist instruction."
        )
    if op == "predict":
        require(type(message["view"]) is dict, "View must be a JSON object.")
    if op in {"qualify", "train"}:
        examples = message["examples"]
        limit = MAX_PAIRS_PER_DEMO if op == "qualify" else MAX_PAIRS
        require(
            type(examples) is list and 0 < len(examples) <= limit,
            "Supervised pair count is outside the supported range.",
        )
        for pair in examples:
            require(
                type(pair) is dict
                and set(pair) == {"input", "target"}
                and type(pair["input"]) is dict,
                "Invalid supervised pair.",
            )
            decision(pair["target"], check_size=op == "train")
    if op == "compare":
        views, candidates = message["views"], message["candidates"]
        require(
            type(views) is list
            and 0 < len(views) <= MAX_COMPARE_VIEWS
            and all(type(view) is dict for view in views),
            "Invalid instruction comparison views.",
        )
        require(
            type(candidates) is list
            and 0 < len(candidates) <= MAX_COMPARE_CANDIDATES
            and all(map(valid_instruction, candidates)),
            "Invalid instruction comparison candidates.",
        )
    if op == "reap":
        known = message["known"]
        require(
            type(known) is list
            and all(map(is_digest, known))
            and len(set(known)) == len(known),
            "Invalid retained release inventory.",
        )
    return op


class ModelWorker:
    def __init__(
        self, base, root, backend_factory=QwenBackend, base_verifier=verify_base
    ):
        self.base = base
        self.root = root
        self.backend_factory = backend_factory
        self.base_verifier = base_verifier
        self.backend = None
        self.releases = None

    def process(self, message):
        op = valid_request(message)
        tool = message["tool"]
        compat = message["compat"]
        if op == "reap":
            removed = Releases(self.root, None).reap(
                tool, compat, set(message["known"])
            )
            return {"removed": removed}
        if self.backend is None:
            base_id = self.base_verifier(self.base)
            self.backend = self.backend_factory(self.base)
            self.releases = Releases(self.root, base_id)
        backend = self.backend
        releases = self.releases
        if op == "init":
            instruction = message.get("instruction", DEFAULT_INSTRUCTION)
            release = releases.publish(
                tool,
                compat,
                None,
                instruction,
                backend.save_initial,
                backend.validate_candidate,
            )
            return {"release": release}
        release = message["release"]
        parent, instruction = releases.read(tool, compat, release)
        if op == "qualify":
            return {
                "release": release,
                "eligible": backend.qualify(message["examples"], instruction),
            }
        backend.bind_release(parent)
        if op == "predict":
            return {
                "release": release,
                "decision": decision(backend.predict(message["view"], instruction)),
            }
        if op == "verify":
            return {"release": release}
        if op == "compare":
            baseline, candidates = backend.compare(
                message["views"], instruction, message["candidates"]
            )
            return {"release": release, "baseline": baseline, "candidates": candidates}
        if op == "instruct":
            new_release = releases.publish(
                tool,
                compat,
                release,
                message["instruction"],
                copy_adapter(parent),
                backend.validate_candidate,
            )
            return {"release": new_release}
        stats = backend.train(message["examples"], instruction)
        new_release = releases.publish(
            tool,
            compat,
            release,
            instruction,
            backend.save_current,
            lambda candidate: backend.validate_candidate(candidate, parent),
        )
        return {"release": new_release, **stats}


def serve(source, sink, worker):
    while line := source.readline(MAX_FRAME + 1):
        identity = ""
        try:
            require(
                len(line) <= MAX_FRAME and line.endswith(b"\n"),
                "Model frame exceeds the limit or is unterminated.",
            )
            message = json_parse(line.decode("utf-8"))
            identity = request_id(message)
            result = worker.process(message)
            reply = {"id": identity, "version": 1, "ok": True, "result": result}
        except WorkerError as error:
            reply = {"id": identity, "version": 1, "ok": False, "error": str(error)}
        except UnicodeError:
            reply = {
                "id": identity,
                "version": 1,
                "ok": False,
                "error": "Expected a UTF-8 JSON frame.",
            }
        except Exception:
            # Provider errors can embed request text, local paths or model configuration.
            reply = {
                "id": identity,
                "version": 1,
                "ok": False,
                "error": "Local model operation failed.",
            }
        sink.write(json_bytes(reply) + b"\n")
        sink.flush()
        if len(line) > MAX_FRAME or not line.endswith(b"\n"):
            break


def absolute_directory(value):
    path = Path(value)
    if not path.is_absolute() or not plain_dir(path) or path.resolve() != path:
        raise argparse.ArgumentTypeError(
            "Expected a real absolute directory without symlinks."
        )
    return path


def checkpoint_path(value):
    path = Path(value)
    if not path.is_absolute() or path.resolve() != path:
        raise argparse.ArgumentTypeError(
            "Expected a canonical absolute checkpoint path."
        )
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, type=checkpoint_path)
    parser.add_argument("--root", type=absolute_directory)
    parser.add_argument("--prepare-lock", action="store_true")
    args = parser.parse_args()
    if args.prepare_lock:
        try:
            print(make_base_lock(args.base))
        except (WorkerError, OSError) as error:
            parser.exit(1, f"Could not prepare the offline lock: {error}\n")
        return
    if args.root is None:
        parser.error("--root is required for the model worker.")
    if (
        args.root == args.base
        or args.base in args.root.parents
        or args.root in args.base.parents
    ):
        parser.error("Checkpoint and adapter directories must be separate.")
    # Isolate protocol stdout even from native dependency logging. Redirect both dependency streams
    # to the null device so errors cannot leak private paths or training data to the supervisor.
    try:
        _owner_fd = own_adapter_root(args.root)
        with (
            os.fdopen(os.dup(sys.stdout.fileno()), "wb", buffering=0) as protocol,
            open(os.devnull, "wb") as quiet,
        ):
            os.dup2(quiet.fileno(), sys.stdout.fileno())
            os.dup2(quiet.fileno(), sys.stderr.fileno())
            serve(sys.stdin.buffer, protocol, ModelWorker(args.base, args.root))
    except WorkerError as error:
        parser.exit(1, f"{error}\n")
    except OSError:
        parser.exit(1, "Could not own or operate the adapter root.\n")


if __name__ == "__main__":
    main()
