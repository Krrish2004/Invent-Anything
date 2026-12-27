"""Private single-flight IA specialist pipe. The TypeScript broker owns all effects."""

from __future__ import annotations

import asyncio
import base64
import binascii
from collections.abc import Callable
from contextlib import redirect_stdout
import json
import math
import os
import re
import sys
from typing import Any, BinaryIO, Literal, TypedDict, cast

VERSION = 1
MAX_FRAME_BYTES = 16 * 1024 * 1024
MAX_VIEW_BYTES = 64 * 1024
MAX_IMAGE_BYTES = 512 * 1024
MAX_VIEW_WITH_IMAGE_BYTES = 1024 * 1024
MAX_DECISION_BYTES = 16 * 1024
MAX_DEMONSTRATIONS = 20
MAX_STEPS = 32
MAX_GEPA_EXAMPLES = 20
MAX_GEPA_COMPARISONS = 60

Object = dict[str, Any]
IDENTIFIER = re.compile(r"[A-Za-z0-9_.:/-]{1,160}", re.ASCII)


class Action(TypedDict):
    kind: Literal["action"]
    operation: str
    arguments: Object


class Finish(TypedDict):
    kind: Literal["finish"]
    deliverables: list[str]
    checks: list[str]
    outstanding: list[str]
    evidence_refs: list[str]


Decision = Action | Finish


class Example(TypedDict):
    input: Object
    target: Decision


class InvalidPacket(ValueError):
    """A fixed, content-free protocol error suitable for returning to the broker."""


class BadFrame(InvalidPacket):
    """The pipe cannot continue because message framing was lost."""


def encode_json(value: Any) -> bytes:
    return json.dumps(
        value, allow_nan=False, ensure_ascii=True, separators=(",", ":"), sort_keys=True
    ).encode("ascii")


def distinct_properties(entries: list[tuple[str, Any]]) -> Object:
    result: Object = {}
    for key, value in entries:
        if key in result:
            raise InvalidPacket("Duplicated JSON property.")
        result[key] = value
    return result


def finite_number(text: str) -> float:
    result = float(text)
    if not math.isfinite(result):
        raise InvalidPacket("Non-finite JSON number.")
    return result


def read_packet(stream: BinaryIO) -> Object | None:
    line = stream.readline(MAX_FRAME_BYTES + 1)
    if not line:
        return None
    if len(line) > MAX_FRAME_BYTES or not line.endswith(b"\n"):
        raise BadFrame("Incomplete or oversized worker frame.")
    try:
        value = json.loads(
            line.decode("utf-8"),
            object_pairs_hook=distinct_properties,
            parse_float=finite_number,
            parse_constant=finite_number,
        )
    except (UnicodeError, ValueError, RecursionError):
        raise InvalidPacket("Invalid JSON worker frame.") from None
    return require_object(value, "Worker frame must be an object.")


def write_packet(stream: BinaryIO, packet: Object) -> None:
    raw = encode_json(packet) + b"\n"
    if len(raw) > MAX_FRAME_BYTES:
        raise InvalidPacket("Worker response exceeds the frame limit.")
    stream.write(raw)
    stream.flush()


def require_object(value: Any, detail: str) -> Object:
    if not isinstance(value, dict):
        raise InvalidPacket(detail)
    return value


def require_list(value: Any, minimum: int, maximum: int, detail: str) -> list[Any]:
    if not isinstance(value, list) or not minimum <= len(value) <= maximum:
        raise InvalidPacket(detail)
    return value


def bounded_integer(value: Any, bound: int, detail: str) -> int:
    if type(value) is not int or not 0 <= value <= bound:
        raise InvalidPacket(detail)
    return value


def is_identifier(value: Any) -> bool:
    return isinstance(value, str) and IDENTIFIER.fullmatch(value) is not None


def bounded_view(value: Any) -> Object:
    view = require_object(value, "Prediction or example input must be an object.")
    if len(encode_json(text_view(view))) > MAX_VIEW_BYTES:
        raise InvalidPacket("Prediction or example input exceeds its transport bound.")
    if "images" in view:
        images = require_list(view["images"], 0, 1, "Expected at most one image.")
        if len(encode_json(view)) > MAX_VIEW_WITH_IMAGE_BYTES:
            raise InvalidPacket("Image view exceeds its transport bound.")
        for image in images:
            check_image(image)
    return view


def text_view(view: Object) -> Object:
    return {key: value for key, value in view.items() if key != "images"}


def check_image(value: Any) -> None:
    image = require_object(value, "Invalid image attachment.")
    if image.keys() != {"media_type", "data_base64"}:
        raise InvalidPacket("Invalid image attachment fields.")
    signature = {
        "image/png": b"\x89PNG\r\n\x1a\n",
        "image/jpeg": b"\xff\xd8\xff",
    }.get(image["media_type"]) if isinstance(image["media_type"], str) else None
    encoded = image["data_base64"]
    if signature is None or not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_IMAGE_BYTES + 2) // 3):
        raise InvalidPacket("Expected a PNG or JPEG image up to 512 KiB.")
    try:
        decoded = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise InvalidPacket("Invalid base64 image attachment.") from None
    if len(decoded) > MAX_IMAGE_BYTES or not decoded.startswith(signature):
        raise InvalidPacket("Image bytes exceed the limit or do not match their media type.")


def checked_decision(value: Any) -> Decision:
    decision = require_object(value, "Decision must be an object.")
    if len(encode_json(decision)) > MAX_DECISION_BYTES:
        raise InvalidPacket("Decision exceeds its transport bound.")
    kind = decision.get("kind")
    if kind == "action":
        if decision.keys() != {"kind", "operation", "arguments"}:
            raise InvalidPacket("Action fields do not match the decision contract.")
        if not is_identifier(decision["operation"]):
            raise InvalidPacket("Invalid action operation ID.")
        arguments = require_object(decision["arguments"], "Action arguments must be an object.")
        if any(not 1 <= len(key) <= 256 for key in arguments):
            raise InvalidPacket("Invalid action argument key.")
        return cast(Action, decision)
    if kind != "finish" or decision.keys() != {
        "kind", "deliverables", "checks", "outstanding", "evidence_refs"
    }:
        raise InvalidPacket("Decision must be a typed action or finish.")
    for field in ("deliverables", "checks", "outstanding", "evidence_refs"):
        items = require_list(decision[field], 0, 96, "Invalid finish list.")
        if not all(isinstance(item, str) and 1 <= len(item) <= 4096 for item in items):
            raise InvalidPacket("Invalid finish item.")
        if field == "outstanding" and (
            not all(map(is_identifier, items)) or len(items) != len(set(items))
        ):
            raise InvalidPacket("Invalid outstanding requirement IDs.")
    return cast(Finish, decision)


def recorded_steps(demonstrations: Any) -> list[Example]:
    selected = require_list(
        demonstrations, 1, MAX_DEMONSTRATIONS, "Expected 1–20 admitted demonstrations."
    )
    examples: list[Example] = []
    for demonstration in selected:
        row = require_object(demonstration, "Invalid recorded demonstration.")
        steps = require_list(row.get("steps"), 1, MAX_STEPS, "Expected 1–32 recorded steps.")
        for raw_step in steps:
            step = require_object(raw_step, "Invalid recorded step.")
            if step.keys() != {"input", "target"}:
                raise InvalidPacket("A recorded step must contain exactly one input and target.")
            examples.append({
                "input": bounded_view(step["input"]),
                "target": checked_decision(step["target"]),
            })
    return examples


def project_examples(demonstrations: Any, example_factory: Callable[..., Any] | None = None) -> list[Example]:
    examples = recorded_steps(demonstrations)
    if example_factory is None:
        from dspy import Example as DspyExample

        example_factory = DspyExample
    result = []
    for step in examples:
        example = example_factory(input=step["input"], target=step["target"]).with_inputs("input")
        result.append({"input": example.inputs()["input"], "target": example.labels()["target"]})
    return result


class Variant(TypedDict):
    id: str
    instructions: str
    instruction_tokens: int
    predictions: list[Any]


def checked_variant(value: Any, count: int) -> Variant:
    row = require_object(value, "Invalid GEPA variant.")
    if row.keys() != {"id", "instructions", "instruction_tokens", "predictions"}:
        raise InvalidPacket("GEPA variants may change instruction text only.")
    if not is_identifier(row["id"]):
        raise InvalidPacket("Invalid GEPA variant ID.")
    instructions = row["instructions"]
    if not isinstance(instructions, str) or not instructions.strip() or len(instructions) > 16_384:
        raise InvalidPacket("Invalid GEPA instruction text.")
    if bounded_integer(row["instruction_tokens"], 8192, "Invalid GEPA instruction token count.") == 0:
        raise InvalidPacket("Invalid GEPA instruction token count.")
    require_list(row["predictions"], count, count, "GEPA predictions must align to recorded steps.")
    return cast(Variant, row)


def comparison_category(target: Decision, raw_prediction: Any) -> str | None:
    if raw_prediction is None:
        return "missing_output"
    try:
        prediction = checked_decision(raw_prediction)
    except InvalidPacket:
        return "invalid_arguments"
    if target["kind"] != prediction["kind"]:
        return "wrong_operation"
    if target["kind"] == "action" and prediction["kind"] == "action":
        if target["operation"] != prediction["operation"]:
            return "wrong_operation"
        if encode_json(target["arguments"]) != encode_json(prediction["arguments"]):
            return "invalid_arguments"
        return None
    teacher = cast(Finish, target)
    observed = cast(Finish, prediction)
    for field, category in (
        ("deliverables", "missing_output"),
        ("checks", "missed_check"),
        ("outstanding", "stale_state"),
        ("evidence_refs", "incomplete_evidence"),
    ):
        if sorted(teacher[field]) != sorted(observed[field]):
            return category
    return None


def evaluate_gepa(request: Object, batch_factory: Callable[..., Any] | None = None) -> Object:
    """Represent replay in a GEPA evaluation batch without running an optimizer or LM."""
    reflection = require_object(request.get("reflection"), "Missing GEPA reflection accounting.")
    if reflection.keys() != {"calls", "tokens"}:
        raise InvalidPacket("Invalid GEPA reflection accounting.")
    bounded_integer(reflection["calls"], 2, "GEPA reflection exceeds two calls.")
    bounded_integer(reflection["tokens"], 8192, "GEPA reflection exceeds 8192 tokens.")
    examples = recorded_steps(request.get("demonstrations"))
    proposals = require_list(request.get("candidates"), 1, 3, "Expected 1–3 GEPA variants.")
    comparisons = len(examples) * (1 + len(proposals))
    if len(examples) > MAX_GEPA_EXAMPLES or comparisons > MAX_GEPA_COMPARISONS:
        raise InvalidPacket("GEPA exceeds 20 examples or 60 comparisons.")
    variants = [
        checked_variant(item, len(examples))
        for item in [request.get("baseline"), *proposals]
    ]
    if len({item["id"] for item in variants}) != len(variants):
        raise InvalidPacket("GEPA variant IDs must be distinct.")
    if batch_factory is None:
        from gepa.core.adapter import EvaluationBatch

        batch_factory = EvaluationBatch
    feedback = []
    for variant in variants:
        categories = [
            comparison_category(example["target"], prediction)
            for example, prediction in zip(examples, variant["predictions"], strict=True)
        ]
        batch = batch_factory(
            outputs=variant["predictions"],
            scores=[float(category is None) for category in categories],
        )
        feedback.append({
            "id": variant["id"],
            "instruction_tokens": variant["instruction_tokens"],
            "mismatches": len(examples) - int(sum(batch.scores)),
            "examples": [
                {"index": index, "category": category}
                for index, category in enumerate(categories)
                if category is not None
            ],
        })
    best = min(feedback, key=lambda item: (item["mismatches"], item["instruction_tokens"]))
    return {
        "recommendation": None if best is feedback[0] else best["id"],
        "comparisons": comparisons,
        "feedback": feedback,
    }


def nooa_predict(view: Object, broker: Callable[[], Decision]) -> Decision:
    # v0.0.13 otherwise auto-probes localhost for an OTLP viewer on Agent init.
    from nooa import Agent, no_trace, strategy
    import nooa.agent as nooa_agent
    from nooa.config import PredictConfig
    from nooa.strategies import PredictStrategy
    from nooa.unifiedllm import LLMResponse, UnifiedLLM

    if not isinstance(getattr(nooa_agent, "_auto_tracing_attempted", None), bool):
        raise InvalidPacket("Cannot disable tracing for this NOOA build.")
    nooa_agent._auto_tracing_attempted = True

    class BrokerClient(UnifiedLLM):
        def __init__(self):
            super().__init__(model="ia-local-broker", context_window=262_144)
            self.used = False

        def count_tokens(self, text: str) -> int:
            # The broker's model worker measures actual prompt tokens. This bound
            # exists only for NOOA's private in-memory prompt representation.
            return len(text.encode("utf-8"))

        def _call_once(self, messages, tools=None, output_model=None, **kwargs):
            raise InvalidPacket("Unexpected synchronous NOOA call.")

        async def _acall_once(self, messages, tools=None, output_model=None, **kwargs):
            if tools is not None or output_model is None or self.used:
                raise InvalidPacket("Unexpected NOOA model request.")
            self.used = True
            # PredictStrategy wraps a union return annotation in a value field.
            return LLMResponse(content=encode_json({"value": broker()}).decode("ascii"))

    class Specialist(Agent):
        """Propose one typed specialist decision for the submitted view."""

        @no_trace
        @strategy(PredictStrategy(config=PredictConfig(max_retries=1)))
        async def decide(self, view: Object) -> Decision:
            """Choose one permissible action or return a structured finish for review."""
            ...

    # Only the broker receives encoded image data. NOOA runs the typed decision
    # method with the text projection and never preprocesses or executes media.
    return checked_decision(asyncio.run(Specialist(llm=BrokerClient()).decide(text_view(view))))


def receive_decision(stream: BinaryIO, request_id: str) -> Decision:
    response = read_packet(stream)
    if (
        response is None
        or response.keys() != {"id", "version", "decision"}
        or response["id"] != request_id
        or type(response["version"]) is not int
        or response["version"] != VERSION
    ):
        raise BadFrame("Invalid or unrelated broker reply.")
    return checked_decision(response["decision"])


def perform(request: Object, request_id: str, source: BinaryIO, output: BinaryIO) -> Object:
    if type(request.get("version")) is not int or request["version"] != VERSION:
        raise InvalidPacket("Unsupported worker protocol version.")
    operation = request.get("op")
    if operation == "predict":
        view = bounded_view(request.get("view"))

        def ask_broker() -> Decision:
            write_packet(output, {"id": request_id, "version": VERSION, "request": "predict", "view": view})
            return receive_decision(source, request_id)

        return {"decision": nooa_predict(view, ask_broker)}
    if operation == "examples":
        return {"examples": project_examples(request.get("demonstrations"))}
    if operation == "gepa":
        return evaluate_gepa(request)
    raise InvalidPacket("Unknown specialist worker operation.")


def serve(source: BinaryIO, output: BinaryIO) -> int:
    while True:
        try:
            request = read_packet(source)
        except InvalidPacket:
            return 1
        if request is None:
            return 0
        request_id = request.get("id")
        if not is_identifier(request_id):
            return 1
        envelope = {"id": request_id, "version": VERSION}
        try:
            with redirect_stdout(sys.stderr):
                result = perform(request, request_id, source, output)
            write_packet(output, {**envelope, "ok": True, "result": result})
        except InvalidPacket as cause:
            write_packet(output, {**envelope, "ok": False, "error": str(cause)})
            if isinstance(cause, BadFrame):
                return 1
        except ImportError:
            write_packet(output, {
                **envelope,
                "ok": False,
                "error": "Required pinned agent dependencies are unavailable.",
            })
        except Exception:
            write_packet(output, {
                **envelope,
                "ok": False,
                "error": "Agent operation failed. Check framework compatibility and input limits.",
            })


def main() -> int:
    os.environ.update({
        "LITELLM_MODE": "PRODUCTION",
        "LITELLM_LOCAL_MODEL_COST_MAP": "True",
        "DO_NOT_TRACK": "1",
        "OTEL_SDK_DISABLED": "true",
        "DSPY_DISABLE_CACHE": "true",
    })
    return serve(sys.stdin.buffer, sys.stdout.buffer)


if __name__ == "__main__":
    raise SystemExit(main())
