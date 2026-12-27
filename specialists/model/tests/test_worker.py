import base64
import io
import json
from pathlib import Path
import select
import subprocess
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ia_model_storage as storage
from ia_model_backend import (
    PINS,
    check_dependency_versions,
    MAX_SEQUENCE,
    QwenBackend,
    WorkerError,
    chat_input,
    decision,
    decision_tokens,
    load_image,
    masked_sequence,
)
from worker import MAX_PAIRS, MAX_PAIRS_PER_DEMO, ModelWorker, serve, valid_request

TOOL_A = "a42e80e4-4de9-4eb1-bbef-4a8e89feca3a"
TOOL_B = "b42e80e4-4de9-4eb1-bbef-4a8e89feca3a"
COMPAT = "a" * 64
ACTION = {"kind": "action", "operation": "read", "arguments": {"page": 1}}
FINISH = {
    "kind": "finish",
    "deliverables": [],
    "checks": [],
    "outstanding": [],
    "evidence_refs": [],
}
PAIR = {"input": {"state": "observed"}, "target": ACTION}


def request(op, tool=TOOL_A, **fields):
    return {
        "id": "test",
        "version": 1,
        "op": op,
        "tool": tool,
        "compat": COMPAT,
        **fields,
    }


class FixtureBackend:
    """Small stand-in for one resident base with one reusable adapter slot."""

    def __init__(self, _base):
        self.current = b"unset"
        self.fail = False
        self.reject_candidate = False
        self.predictions = []

    def bind_release(self, path):
        self.current = path.read_bytes()

    def predict(self, view, instruction):
        self.predictions.append((self.current, view, instruction))
        return ACTION

    def save_initial(self, path):
        self.current = b"zero"
        path.write_bytes(self.current)

    def validate_candidate(self, path, parent=None):
        if self.reject_candidate:
            raise WorkerError("Fixture load check failed.")
        expected = self.current
        if parent is not None:
            self.bind_release(parent)
        self.bind_release(path)
        assert self.current == expected

    def save_current(self, path):
        path.write_bytes(self.current)

    def train(self, examples, instruction):
        self.current += b"-trained"
        if self.fail:
            raise WorkerError("Fixture training failed.")
        return {"pairs": len(examples), "supervised_tokens": 5, "loss": 0.25}

    def qualify(self, examples, instruction):
        return all(pair["input"].get("fits", True) for pair in examples)

    def compare(self, views, baseline, candidates):
        versions = [
            {
                "id": name,
                "instructions": instruction,
                "instruction_tokens": 10,
                "predictions": [self.predict(view, instruction) for view in views],
            }
            for name, instruction in zip(
                ["baseline", "candidate-0"], [baseline, *candidates], strict=True
            )
        ]
        return versions[0], versions[1:]


class DependencyTests(unittest.TestCase):
    def test_torchvision_required_and_wheel_build_tags_allowed(self):
        self.assertEqual(PINS["torchvision"], "0.29.2")
        versions = dict(PINS)
        for suffix in ("+cpu", "+cu132"):
            for name in ("torch", "torchvision"):
                versions[name] = PINS[name] + suffix
            with patch(
                "ia_model_backend.metadata.version", side_effect=versions.__getitem__
            ):
                check_dependency_versions()
        versions["torchvision"] = "0.29.1+cu132"
        with patch(
            "ia_model_backend.metadata.version", side_effect=versions.__getitem__
        ):
            with self.assertRaisesRegex(WorkerError, "torchvision"):
                check_dependency_versions()


class WorkerTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.created = []

        def factory(base):
            backend = FixtureBackend(base)
            self.created.append(backend)
            return backend

        self.worker = ModelWorker(self.root, self.root, factory, lambda _base: "0" * 64)

    def release(self, op="init", tool=TOOL_A, **fields):
        return self.worker.process(request(op, tool, **fields))["release"]

    def test_version_and_decision_validation_precedes_model_load(self):
        for bad in (
            request("init", version=True),
            request("init", tool="../other"),
            request("init", unknown=1),
            request("predict", release="a" * 64, view=[]),
            request("train", release="a" * 64, examples=[]),
            request("train", release="a" * 64, examples=[PAIR] * (MAX_PAIRS + 1)),
            request(
                "train",
                release="a" * 64,
                examples=[{"input": {}, "target": {"kind": "finish"}}],
            ),
        ):
            with self.assertRaises(WorkerError):
                self.worker.process(bad)
        self.assertEqual(self.created, [])
        self.assertEqual(decision(FINISH), FINISH)
        self.assertEqual(
            valid_request(request("train", release="a" * 64, examples=[PAIR])), "train"
        )

    def test_train_switches_by_tool_and_revision_and_keeps_one_base(self):
        a_zero = self.release(tool=TOOL_A)
        b_zero = self.release(tool=TOOL_B)
        self.assertNotEqual(a_zero, b_zero)
        changed = self.release("train", release=a_zero, examples=[PAIR])
        for tool, release in (
            (TOOL_A, changed),
            (TOOL_B, b_zero),
            (TOOL_A, a_zero),
            (TOOL_A, changed),
        ):
            result = self.worker.process(
                request("predict", tool, release=release, view={})
            )
            self.assertEqual(result, {"release": release, "decision": ACTION})
        self.assertEqual(len(self.created), 1)
        self.assertEqual(
            [seen[0] for seen in self.created[0].predictions],
            [b"zero-trained", b"zero", b"zero", b"zero-trained"],
        )
        self.assertEqual(self.release("verify", release=changed), changed)
        self.assertEqual(self.release("init"), a_zero)
        candidate = self.root / TOOL_A / changed
        self.assertEqual(
            {path.name for path in candidate.iterdir()},
            {"manifest.json", storage.ARTIFACT},
        )
        self.assertNotIn(b"observed", (candidate / "manifest.json").read_bytes())

    def test_failed_train_and_staging_leave_parent_loadable(self):
        release = self.release()
        backend = self.created[0]
        for mutate in ("fail", "reject_candidate"):
            setattr(backend, mutate, True)
            with self.assertRaises(WorkerError):
                self.release("train", release=release, examples=[PAIR])
            setattr(backend, mutate, False)
            self.assertEqual(
                [path.name for path in (self.root / TOOL_A).iterdir()], [release]
            )
            self.assertEqual(self.release("verify", release=release), release)
            self.assertEqual(backend.current, b"zero")

    def test_edited_instruction_keeps_identical_weights(self):
        release = self.release()
        revised = self.release(
            "instruct",
            release=release,
            instruction="Prefer the smallest sufficient check.",
        )
        self.assertNotEqual(revised, release)
        before = self.root / TOOL_A / release / storage.ARTIFACT
        after = self.root / TOOL_A / revised / storage.ARTIFACT
        self.assertEqual(before.read_bytes(), after.read_bytes())
        self.worker.process(request("predict", release=revised, view={}))
        self.assertEqual(
            self.created[0].predictions[-1][2], "Prefer the smallest sufficient check."
        )

    def test_tampering_and_cross_binding_fail_before_prediction(self):
        release = self.release()
        for message in (
            request("verify", TOOL_B, release=release),
            request("verify", release=release, compat="b" * 64),
        ):
            with self.assertRaises(WorkerError):
                self.worker.process(message)
        weights = self.root / TOOL_A / release / storage.ARTIFACT
        weights.write_bytes(b"tampered")
        with self.assertRaisesRegex(WorkerError, "weights digest mismatch"):
            self.worker.process(request("predict", release=release, view={}))
        self.assertEqual(self.created[0].predictions, [])

    def test_protocol_errors_keep_request_id_and_allow_recovery(self):
        lines = (
            b'{"id":"x","id":"y"}\n',
            storage.json_bytes(request("verify", release="f" * 64)) + b"\n",
            storage.json_bytes(request("init")) + b"\n",
        )
        output = io.BytesIO()
        serve(io.BytesIO(b"".join(lines)), output, self.worker)
        duplicate, missing, initialized = [
            json.loads(line) for line in output.getvalue().splitlines()
        ]
        self.assertEqual(
            duplicate,
            {"id": "", "version": 1, "ok": False, "error": "Duplicate JSON key."},
        )
        self.assertEqual((missing["id"], missing["ok"]), ("test", False))
        self.assertTrue(initialized["ok"])

    def test_protocol_drops_raw_dependency_error(self):
        output = io.BytesIO()
        with patch.object(
            self.worker, "process", side_effect=RuntimeError("private input")
        ):
            serve(
                io.BytesIO(storage.json_bytes(request("init")) + b"\n"),
                output,
                self.worker,
            )
        self.assertEqual(
            json.loads(output.getvalue())["error"], "Local model operation failed."
        )

    def test_qualification_is_bounded_and_does_not_publish_a_release(self):
        release = self.release()
        with self.assertRaisesRegex(WorkerError, "pair count"):
            self.worker.process(
                request(
                    "qualify",
                    release=release,
                    examples=[PAIR] * (MAX_PAIRS_PER_DEMO + 1),
                )
            )
        for fits in (True, False):
            result = self.worker.process(
                request(
                    "qualify",
                    release=release,
                    examples=[{"input": {"fits": fits}, "target": ACTION}],
                )
            )
            self.assertEqual(result, {"release": release, "eligible": fits})
        self.assertEqual(
            [path.name for path in (self.root / TOOL_A).iterdir()], [release]
        )

    def test_comparison_uses_release_instruction_and_does_not_publish(self):
        release = self.release(instruction="Actual baseline")
        result = self.worker.process(
            request("compare", release=release, views=[{}], candidates=["Candidate"])
        )
        self.assertEqual(result["release"], release)
        self.assertEqual(result["baseline"]["instructions"], "Actual baseline")
        self.assertEqual(result["candidates"][0]["instructions"], "Candidate")
        self.assertEqual(
            [path.name for path in (self.root / TOOL_A).iterdir()], [release]
        )
        for fields in (
            {"views": [{}] * 16, "candidates": ["One"]},
            {"views": [{}], "candidates": ["One"] * 4},
        ):
            with self.assertRaises(WorkerError):
                self.worker.process(request("compare", release=release, **fields))

    def test_isolated_cli_serves_without_importing_model_dependencies(self):
        base = self.root / "base"
        base.mkdir()
        root = self.root / "adapters"
        root.mkdir(mode=0o700)
        output = subprocess.run(
            [
                sys.executable,
                "-B",
                "-I",
                "-u",
                str(Path(__file__).resolve().parents[1] / "worker.py"),
                "--base",
                str(base),
                "--root",
                str(root),
            ],
            input=storage.json_bytes(request("init")) + b"\n",
            capture_output=True,
            timeout=5,
            check=True,
        )
        self.assertEqual(output.stderr, b"")
        self.assertFalse(json.loads(output.stdout)["ok"])

    @unittest.skipUnless(
        sys.platform == "linux", "Kernel flock coverage requires Linux"
    )
    def test_worker_process_owns_adapter_root_until_exit(self):
        script = Path(__file__).resolve().parents[1] / "worker.py"
        # Reap can start without checkpoint files, then leaves the process and its lock alive.
        command = [
            sys.executable,
            "-B",
            "-I",
            "-u",
            str(script),
            "--base",
            str(self.root / "absent"),
            "--root",
            str(self.root / "root"),
        ]
        (self.root / "root").mkdir(mode=0o700)
        reap = storage.json_bytes(request("reap", known=[])) + b"\n"
        with subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        ) as first:
            try:
                first.stdin.write(reap)
                first.stdin.flush()
                readers, _, _ = select.select([first.stdout], [], [], 5)
                self.assertTrue(readers, "The first worker never answered")
                self.assertEqual(
                    json.loads(first.stdout.readline())["result"], {"removed": 0}
                )
                blocked = subprocess.run(
                    command, input=reap, capture_output=True, timeout=5, check=False
                )
                self.assertEqual(blocked.returncode, 1)
                self.assertEqual(blocked.stdout, b"")
                self.assertIn(b"still owns the adapter root", blocked.stderr)
            finally:
                first.kill()
                first.wait(timeout=5)
        successor = subprocess.run(
            command, input=reap, capture_output=True, timeout=5, check=True
        )
        self.assertEqual(json.loads(successor.stdout)["result"], {"removed": 0})

    def test_reap_only_removes_worker_owned_orphans_without_loading_checkpoint(self):
        known_release = self.release()
        abandoned_release = self.release(
            "instruct", release=known_release, instruction="Abandoned"
        )
        other_compat = self.worker.process(request("init", compat="b" * 64))["release"]
        tool_dir = self.root / TOOL_A
        staged = tool_dir / ".stage-worker-owned"
        staged.mkdir()
        (staged / storage.STAGE_MARKER).write_bytes(
            storage.Releases._stage_identity(TOOL_A, COMPAT)
        )
        foreign = tool_dir / ".stage-unclaimed"
        foreign.mkdir()
        malformed = tool_dir / ("c" * 64)
        malformed.mkdir()
        linked = tool_dir / ("d" * 64)
        linked.symlink_to(staged, target_is_directory=True)

        def unexpected_load(_base):
            self.fail("Reap must not load or verify the checkpoint")

        cold = ModelWorker(
            self.root / "absent", self.root, unexpected_load, unexpected_load
        )
        self.assertEqual(
            cold.process(request("reap", known=[known_release])), {"removed": 2}
        )
        self.assertFalse(staged.exists())
        self.assertFalse((tool_dir / abandoned_release).exists())
        self.assertEqual(
            {path.name for path in tool_dir.iterdir()},
            {known_release, other_compat, foreign.name, malformed.name, linked.name},
        )


class StorageAndRenderingTests(unittest.TestCase):
    def test_frozen_weight_mutation_poisoning_is_sticky(self):
        backend = object.__new__(QwenBackend)
        parameter = SimpleNamespace(requires_grad=False, _version=2)
        backend.base_weights = [(parameter, 2)]
        backend.poisoned = False
        backend._base_unchanged()
        parameter._version = 3
        with self.assertRaisesRegex(WorkerError, "Frozen base changed"):
            backend._base_unchanged()
        parameter._version = 2
        with self.assertRaisesRegex(WorkerError, "Frozen base changed"):
            backend._base_unchanged()

    def test_backend_qualification_reuses_token_bounds_and_reports_malformed_input(
        self,
    ):
        backend = object.__new__(QwenBackend)
        backend.eos = 1
        backend.special_tokens = {1, 2}
        backend.processor = SimpleNamespace(
            tokenizer=SimpleNamespace(encode=lambda *_args, **_kw: [51])
        )

        def rendered(view, _instruction):
            length = view.get("tokens", 1)
            if not isinstance(length, int):
                raise WorkerError("Bad fixture view.")
            return {"input_ids": [SimpleNamespace(tolist=lambda: [9] * length)]}

        backend._inputs = rendered
        self.assertTrue(backend.qualify([PAIR], "instruction"))
        oversized = {"input": {"tokens": MAX_SEQUENCE}, "target": ACTION}
        self.assertFalse(backend.qualify([PAIR, oversized], "instruction"))
        with self.assertRaisesRegex(WorkerError, "Bad fixture view"):
            backend.qualify(
                [oversized, {"input": {"tokens": "bad"}, "target": ACTION}],
                "instruction",
            )

    def test_backend_comparison_counts_tokens_and_preserves_view_order(self):
        backend = object.__new__(QwenBackend)
        backend.processor = SimpleNamespace(
            tokenizer=SimpleNamespace(
                encode=lambda instruction, **_kw: instruction.split()
            )
        )
        backend._base_unchanged = lambda: None

        def predict(view, instruction):
            if view.get("fail"):
                raise WorkerError("Fixture response invalid.")
            return {
                "kind": "action",
                "operation": "read",
                "arguments": {"result": instruction},
            }

        backend.predict = predict
        baseline, variants = backend.compare(
            [{}, {"fail": True}], "Original instructions", ["Shorter", "New candidate"]
        )
        self.assertEqual(baseline["id"], "baseline")
        self.assertEqual(baseline["instruction_tokens"], 2)
        self.assertEqual(
            [item["id"] for item in variants], ["candidate-0", "candidate-1"]
        )
        self.assertEqual(variants[0]["instruction_tokens"], 1)
        self.assertEqual(
            variants[0]["predictions"][0]["arguments"], {"result": "Shorter"}
        )
        self.assertIsNone(variants[0]["predictions"][1])

    def test_model_token_output_must_terminate_without_embedded_control_tokens(self):
        self.assertEqual(decision_tokens([5, 6, 1], {1}, {1, 2}), [5, 6])
        with self.assertRaisesRegex(WorkerError, "did not terminate"):
            decision_tokens([5, 6], {1}, {1, 2})
        with self.assertRaisesRegex(WorkerError, "control tokens"):
            decision_tokens([5, 2, 1], {1}, {1, 2})

    def test_checkpoint_lock_hashes_inventory_and_refuses_symlinks_and_overwriting(
        self,
    ):
        with TemporaryDirectory() as directory:
            base = Path(directory)
            required = {name: name.encode("utf-8") for name in storage.REQUIRED}
            for name, data in required.items():
                (base / name).write_bytes(data)
            anchors = {
                name: storage.digest(required[name]) for name in storage.UPSTREAM
            }
            with patch.object(storage, "UPSTREAM", anchors):
                base_id = storage.make_base_lock(base)
                self.assertEqual(storage.verify_base(base), base_id)
                # Do not let Transformer auto-detection redirect to a separate base through PEFT.
                (base / "adapter_config.json").write_text("{}")
                with self.assertRaisesRegex(WorkerError, "Unexpected checkpoint file"):
                    storage.verify_base(base)
                (base / "adapter_config.json").unlink()
                with self.assertRaisesRegex(WorkerError, "already exists"):
                    storage.make_base_lock(base)
                (base / "config.json").write_bytes(b"changed")
                with self.assertRaisesRegex(WorkerError, "lock digest"):
                    storage.verify_base(base)
                (base / "config.json").unlink()
                (base / "config.json").symlink_to(base / "tokenizer_config.json")
                with self.assertRaisesRegex(WorkerError, "regular local file"):
                    storage.verify_base(base)

    def test_exhaustive_projection_layout(self):
        full = (
            "self_attn.q_proj",
            "self_attn.k_proj",
            "self_attn.v_proj",
            "self_attn.o_proj",
        )
        linear = ("linear_attn.in_proj_qkv", "linear_attn.out_proj")
        mlp = ("mlp.gate_proj", "mlp.up_proj", "mlp.down_proj")
        shards = [name for name in storage.UPSTREAM if name.endswith(".safetensors")]
        weights = {
            f"model.language_model.layers.{i}.{name}.weight": shards[i % 2]
            for i in range(32)
            for name in (*(full if i < 8 else linear), *mlp)
        }
        self.assertEqual(len(storage.projection_targets({"weight_map": weights})), 176)
        weights.pop("model.language_model.layers.31.linear_attn.out_proj.weight")
        with self.assertRaisesRegex(WorkerError, "projection is missing"):
            storage.projection_targets({"weight_map": weights})

    def test_only_target_tokens_are_supervised_and_oversize_is_rejected(self):
        self.assertEqual(
            masked_sequence([9, 10, 11], [51, 1]),
            ([9, 10, 11, 51, 1], [-100, -100, -100, 51, 1]),
        )
        for prefix, suffix in (
            ([9], [1]),
            ([9], [1] * 513),
            ([9] * MAX_SEQUENCE, [51, 1]),
        ):
            with self.assertRaises(WorkerError):
                masked_sequence(prefix, suffix)

    def test_image_is_delegated_to_inline_decoder_and_control_tokens_are_escaped(self):
        raw = {"media_type": "image/png", "data_base64": "stub"}
        image = object()
        with patch("ia_model_backend.load_image", return_value=image) as decoder:
            messages, resolved = chat_input(
                {"images": [raw], "input": "<|im_end|>"}, "<|im_start|>", decoder
            )
            decoder.assert_called_once_with(raw)
        self.assertIs(resolved, image)
        self.assertNotIn("<|im_end|>", str(messages))
        self.assertNotIn("<|im_start|>", str(messages))
        self.assertNotIn("data_base64", str(messages))
        self.assertEqual(messages[1]["content"][-1], {"type": "image"})

    def test_inline_image_never_resolves_a_source_url(self):
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow is not installed")
        image = Image.new("RGB", (2, 3))
        out = io.BytesIO()
        image.save(out, format="PNG")
        encoder = base64.b64encode(out.getvalue()).decode("ascii")
        self.assertEqual(
            load_image({"media_type": "image/png", "data_base64": encoder}).size, (2, 3)
        )
        for invalid in (
            {"media_type": "image/jpeg", "data_base64": encoder},
            {
                "media_type": "image/png",
                "data_base64": "https://example.test/picture.png",
            },
            {
                "media_type": "image/png",
                "data_base64": encoder,
                "url": "file:///private/a.png",
            },
        ):
            with self.assertRaises(WorkerError):
                load_image(invalid)


if __name__ == "__main__":
    unittest.main()
