import base64
import io
import json
from pathlib import Path
import subprocess
import sys
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import worker


ACTION = {"kind": "action", "operation": "read_record", "arguments": {"id": 1}}
FINISH = {
    "kind": "finish",
    "deliverables": ["record-1"],
    "checks": ["row counted"],
    "outstanding": [],
    "evidence_refs": ["evidence-1"],
}


def demos(*targets):
    return [{"steps": [
        {"input": {"visible_history": ["previous operation failed"]}, "target": target}
        for target in targets
    ], "assignment_id": "synthetic"}]


class SyntheticExample:
    def __init__(self, **fields):
        self.fields = fields
        self.input_keys = set()

    def with_inputs(self, *names):
        self.input_keys.update(names)
        return self

    def inputs(self):
        return {name: self.fields[name] for name in self.input_keys}

    def labels(self):
        return {name: value for name, value in self.fields.items() if name not in self.input_keys}


def synthetic_nooa():
    modules = {
        name: ModuleType(name)
        for name in ("nooa", "nooa.agent", "nooa.config", "nooa.strategies", "nooa.unifiedllm")
    }

    class UnifiedLLM:
        def __init__(self, **options):
            self.options = options

    class Agent:
        def __init__(self, llm):
            if not modules["nooa.agent"]._auto_tracing_attempted:
                raise AssertionError("A worker must disable the NOOA auto-probe first")
            self.llm = llm

    def strategy(configured):
        if configured.config.max_retries != 1:
            raise AssertionError("A worker must allow exactly one prediction")

        def decorate(method):
            if method.__annotations__.get("return") != "Decision":
                raise AssertionError("The prediction must have the decision contract")

            async def predict(self, view):
                response = await self.llm._acall_once(
                    [], tools=None, output_model=object()
                )
                return json.loads(response.content)["value"]

            return predict

        return decorate

    modules["nooa"].Agent = Agent
    modules["nooa"].strategy = strategy
    modules["nooa"].no_trace = lambda function: function
    modules["nooa.agent"]._auto_tracing_attempted = False
    modules["nooa.config"].PredictConfig = SimpleNamespace
    modules["nooa.strategies"].PredictStrategy = SimpleNamespace
    modules["nooa.unifiedllm"].UnifiedLLM = UnifiedLLM
    modules["nooa.unifiedllm"].LLMResponse = SimpleNamespace
    return modules


def packet(operation, **fields):
    return {"id": "request-1", "version": 1, "op": operation, **fields}


def run_pipe(*packets):
    source = io.BytesIO()
    for frame in packets:
        worker.write_packet(source, frame)
    source.seek(0)
    output = io.BytesIO()
    status = worker.serve(source, output)
    return status, [json.loads(line) for line in output.getvalue().splitlines()]


class WorkerTest(unittest.TestCase):
    def test_examples_preserve_predecision_view_and_label_order(self):
        examples = worker.project_examples(demos(ACTION, FINISH), SyntheticExample)
        self.assertEqual(
            examples,
            [{"input": {"visible_history": ["previous operation failed"]}, "target": target}
             for target in (ACTION, FINISH)],
        )
        self.assertEqual(set(examples[0]), {"input", "target"})
        with self.assertRaises(worker.InvalidPacket):
            worker.project_examples([{"steps": []}], SyntheticExample)
        with self.assertRaises(worker.InvalidPacket):
            worker.project_examples(demos({**ACTION, "code": "extra field"}), SyntheticExample)

    def test_predict_spans_one_broker_request_and_validates_response(self):
        view = {"remaining": ["REQ-1"], "allowed_operations": ["read_record"]}
        with patch.dict(sys.modules, synthetic_nooa()):
            status, frames = run_pipe(
                packet("predict", view=view),
                {"id": "request-1", "version": 1, "decision": ACTION},
            )
        self.assertEqual(status, 0)
        self.assertEqual(frames, [
            {"id": "request-1", "version": 1, "request": "predict", "view": view},
            {"id": "request-1", "version": 1, "ok": True, "result": {"decision": ACTION}},
        ])

    def test_projects_only_a_bounded_image_attachment(self):
        prefix = b"\x89PNG\r\n\x1a\n"
        payload = prefix + b"\x00" * (worker.MAX_IMAGE_BYTES - len(prefix))
        attachment = {"media_type": "image/png", "data_base64": base64.b64encode(payload).decode()}
        view = {"observations": ["synthetic"], "images": [attachment]}
        self.assertEqual(worker.bounded_view(view), view)
        self.assertEqual(worker.text_view(view), {"observations": ["synthetic"]})
        projected = [{"steps": [{"input": view, "target": ACTION}]}]
        self.assertEqual(worker.project_examples(projected, SyntheticExample)[0]["input"], view)
        for invalid in (
            {"images": [attachment, attachment]},
            {"images": [{**attachment, "media_type": "image/jpeg"}]},
            {"images": [{**attachment, "data_base64": "!!!!"}]},
            {"images": [{**attachment, "data_base64": base64.b64encode(payload + b"!").decode()}]},
            {"observations": ["x" * worker.MAX_VIEW_BYTES]},
        ):
            with self.subTest(keys=invalid.keys()), self.assertRaises(worker.InvalidPacket):
                worker.bounded_view(invalid)

    def test_unrelated_broker_reply_closes_pipe_and_invalid_decisions_do_not_retry(self):
        with patch.dict(sys.modules, synthetic_nooa()):
            status, frames = run_pipe(
                packet("predict", view={}),
                {"id": "unrelated", "version": 1, "decision": ACTION},
            )
        self.assertEqual(status, 1)
        self.assertEqual(len(frames), 2)
        self.assertFalse(frames[1]["ok"])

        with patch.dict(sys.modules, synthetic_nooa()):
            status, frames = run_pipe(
                packet("predict", view={}),
                {"id": "request-1", "version": 1, "decision": {**ACTION, "code": "extra field"}},
            )
        self.assertEqual(status, 0)
        self.assertEqual(len(frames), 2)
        self.assertFalse(frames[1]["ok"])
        self.assertNotIn("extra field", frames[1]["error"])

    def test_gepa_uses_existing_comparisons_and_prefers_baseline_on_ties(self):
        def variant(identifier, tokens, decisions):
            return {
                "id": identifier,
                "instructions": f"Instruction {identifier}",
                "instruction_tokens": tokens,
                "predictions": decisions,
            }

        request = packet(
            "gepa",
            demonstrations=demos(ACTION, FINISH),
            baseline=variant("base", 30, [ACTION, FINISH]),
            candidates=[
                variant("different", 1, [{**ACTION, "arguments": {"id": True}}, FINISH]),
                variant("tied", 30, [ACTION, FINISH]),
            ],
            reflection={"calls": 2, "tokens": 8192},
        )
        result = worker.evaluate_gepa(request, SimpleNamespace)
        self.assertIsNone(result["recommendation"])
        self.assertEqual(result["comparisons"], 6)
        self.assertEqual(result["feedback"][1]["examples"], [
            {"index": 0, "category": "invalid_arguments"},
        ])
        request["candidates"][1]["instruction_tokens"] = 29
        self.assertEqual(worker.evaluate_gepa(request, SimpleNamespace)["recommendation"], "tied")

        request["reflection"]["tokens"] = 8193
        with self.assertRaisesRegex(worker.InvalidPacket, "8192"):
            worker.evaluate_gepa(request, SimpleNamespace)
        request["reflection"]["tokens"] = 8192
        request["demonstrations"] = demos(*([ACTION] * 20))
        request["candidates"].append(variant("third", 25, [ACTION, FINISH]))
        with self.assertRaisesRegex(worker.InvalidPacket, "60 comparisons"):
            worker.evaluate_gepa(request, SimpleNamespace)

    def test_isolated_worker_rejects_unknown_versions_and_runs_until_eof(self):
        program = Path(worker.__file__).resolve()
        result = subprocess.run(
            [sys.executable, "-I", "-u", str(program)],
            input=b'{"id":"request-1","version":true,"op":"predict"}\n',
            capture_output=True,
            check=True,
            timeout=5,
        )
        self.assertEqual(json.loads(result.stdout), {
            "id": "request-1", "version": 1, "ok": False,
            "error": "Unsupported worker protocol version.",
        })
        self.assertEqual(result.stderr, b"")

    def test_bad_json_does_not_leak_payload_or_guess_request_id(self):
        source = io.BytesIO(b'{"id":"private","id":"duplicate","version":1}\n')
        output = io.BytesIO()
        self.assertEqual(worker.serve(source, output), 1)
        self.assertEqual(output.getvalue(), b"")


if __name__ == "__main__":
    unittest.main()
