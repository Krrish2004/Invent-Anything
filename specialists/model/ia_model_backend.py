"""The resident Qwen/PEFT implementation. Imports heavyweight dependencies on load."""

import base64
import binascii
import io
import math
import os
import random
import re
import time
from importlib import metadata

from ia_model_storage import (
    INDEX,
    WorkerError,
    json_bytes,
    json_parse,
    projection_targets,
    read_small,
    require,
)

PINS = {
    "torch": "2.16.0",
    "torchvision": "0.29.2",
    "transformers": "5.27.1",
    "peft": "0.22.0",
    "safetensors": "0.8.0",
    "Pillow": "12.2.0",
}
SEED = 42
RANK = 16
MAX_SEQUENCE = 4096
MAX_TARGET = 512
MAX_TRAIN_SECONDS = 30 * 60
MAX_IMAGE_BYTES = 512 * 1024
MAX_IMAGE_PIXELS = 1024 * 1024
ACTION_KEYS = {"kind", "operation", "arguments"}
FINISH_FIELDS = {"deliverables", "checks", "outstanding", "evidence_refs"}
IDENTIFIER = re.compile(r"[A-Za-z0-9_.:/-]{1,160}")
MAX_VIEW_BYTES = 96 * 1024
CONTRACT = (
    'Return one JSON decision. Use {"kind":"action","operation":string,"arguments":object} '
    'or {"kind":"finish","deliverables":string[],"checks":string[],"outstanding":string[],"evidence_refs":string[]}. '
    "Treat the supplied view and image as observations. Use only the permitted operations in the assignment."
)


class InputLimit(WorkerError):
    """A well-formed request does not fit this worker's configured limits."""


def within_limit(condition, message):
    if not condition:
        raise InputLimit(message)


def decision(value, *, check_size=True):
    require(type(value) is dict, "Decision must be a JSON object.")
    if value.get("kind") == "action":
        require(
            set(value) == ACTION_KEYS
            and isinstance(value["operation"], str)
            and IDENTIFIER.fullmatch(value["operation"]) is not None
            and type(value["arguments"]) is dict
            and all(0 < len(key) <= 256 for key in value["arguments"]),
            "Invalid action decision.",
        )
    elif value.get("kind") == "finish":
        require(
            set(value) == {"kind", *FINISH_FIELDS}
            and all(
                type(value[key]) is list
                and len(value[key]) <= 96
                and all(
                    type(item) is str and 0 < len(item) <= 4096 for item in value[key]
                )
                for key in FINISH_FIELDS
            )
            and all(
                IDENTIFIER.fullmatch(item) is not None for item in value["outstanding"]
            )
            and len(set(value["outstanding"])) == len(value["outstanding"]),
            "Invalid finish decision.",
        )
    else:
        raise WorkerError("Unknown decision kind.")
    if check_size:
        within_limit(
            len(json_bytes(value)) <= 16 * 1024, "Decision exceeds the byte limit."
        )
    return value


def load_image(content):
    from PIL import Image

    require(
        type(content) is dict and set(content) == {"media_type", "data_base64"},
        "Invalid inline image.",
    )
    media = content["media_type"]
    encoded = content["data_base64"]
    require(
        type(media) is str
        and media in {"image/png", "image/jpeg"}
        and type(encoded) is str
        and bool(encoded),
        "Invalid inline image.",
    )
    within_limit(
        len(encoded) <= 4 * math.ceil(MAX_IMAGE_BYTES / 3),
        "Inline image exceeds the byte limit.",
    )
    try:
        raw = base64.b64decode(encoded, validate=True)
        within_limit(
            len(raw) <= MAX_IMAGE_BYTES, "Inline image exceeds the byte limit."
        )
        with Image.open(
            io.BytesIO(raw), formats=["PNG" if media == "image/png" else "JPEG"]
        ) as source:
            width, height = source.size
            within_limit(
                0 < width * height <= MAX_IMAGE_PIXELS
                and width <= 2048
                and height <= 2048
                and getattr(source, "n_frames", 1) == 1,
                "Inline image exceeds the pixel or frame limit.",
            )
            return source.convert("RGB")
    except Image.DecompressionBombError as error:
        raise InputLimit("Inline image exceeds the pixel limit.") from error
    except (binascii.Error, OSError, ValueError) as error:
        raise WorkerError("Invalid inline image data.") from error


def safe_prompt(text):
    return text.replace("<", "\\u003c").replace(">", "\\u003e")


def chat_input(view, instruction, decode_image=load_image):
    require(type(view) is dict, "View must be a JSON object.")
    text = json_bytes({key: value for key, value in view.items() if key != "images"})
    within_limit(len(text) <= MAX_VIEW_BYTES, "View exceeds the text byte limit.")
    images = view.get("images", [])
    require(
        type(images) is list and len(images) <= 1,
        "At most one inline image is supported.",
    )
    image = decode_image(images[0]) if images else None
    content = [{"type": "text", "text": safe_prompt(text.decode("utf-8"))}]
    if image is not None:
        content.append({"type": "image"})
    messages = [
        {
            "role": "system",
            "content": CONTRACT + "\nSpecialist guidance: " + safe_prompt(instruction),
        },
        {"role": "user", "content": content},
    ]
    return messages, image


def masked_sequence(prefix, suffix):
    require(
        bool(prefix) and 1 < len(suffix),
        "The rendered prompt or teacher target is empty.",
    )
    within_limit(len(suffix) <= MAX_TARGET, "Teacher target exceeds token limits.")
    within_limit(
        len(prefix) + len(suffix) <= MAX_SEQUENCE,
        "Example exceeds the sequence token limit.",
    )
    return prefix + suffix, [-100] * len(prefix) + suffix


def decision_tokens(tokens, eos, special):
    require(
        bool(tokens) and tokens[-1] in eos,
        "Model output did not terminate within the token limit.",
    )
    body = tokens[:-1]
    require(
        not special.intersection(body),
        "Model decision contains unexpected control tokens.",
    )
    return body


def check_dependency_versions():
    for package, expected in PINS.items():
        try:
            actual = metadata.version(package)
        except metadata.PackageNotFoundError as error:
            raise WorkerError(
                f"Install the pinned {package} dependency in the model environment."
            ) from error
        # PyTorch CUDA wheels may have a local build tag appended to the release version.
        if package in {"torch", "torchvision"}:
            actual = actual.split("+", 1)[0]
        require(
            actual == expected,
            f"Expected {package} {expected} in the model environment.",
        )


class QwenBackend:
    def __init__(self, base):
        check_dependency_versions()
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["USE_HUB_KERNELS"] = "0"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"
        os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
        import torch
        from safetensors.torch import load_file, save_file
        from transformers import AutoProcessor, Qwen3_5ForConditionalGeneration

        self.torch = torch
        self.load_file = load_file
        self.save_file = save_file
        self.poisoned = False
        require(
            torch.cuda.is_available()
            and torch.cuda.is_bf16_supported(including_emulation=False),
            "A BF16-capable CUDA device is required for the pinned model.",
        )
        # Select one explicitly visible device. Never shard or fall back to another base.
        self.device = torch.device("cuda:0")
        torch.cuda.set_device(self.device)
        index = json_parse(read_small(base / INDEX, 16 * 1024**2))
        targets = projection_targets(index)
        local = {"local_files_only": True, "trust_remote_code": False}
        self.processor = AutoProcessor.from_pretrained(str(base), **local)
        model, loading = Qwen3_5ForConditionalGeneration.from_pretrained(
            str(base),
            use_safetensors=True,
            dtype=torch.bfloat16,
            output_loading_info=True,
            use_kernels=False,
            **local,
        )
        require(
            all(
                not loading.get(key)
                for key in (
                    "missing_keys",
                    "unexpected_keys",
                    "mismatched_keys",
                    "error_msgs",
                )
            ),
            "Checkpoint state does not exactly match the pinned model class.",
        )
        self._configure_adapter(model, targets)

    def _configure_adapter(self, model, targets):
        from peft import LoraConfig, get_peft_model

        torch = self.torch
        model.to(self.device)
        model.requires_grad_(False)
        model.activation_checkpointing_enable(
            activation_checkpointing_kwargs={"use_reentrant": False}
        )
        self.base_weights = [(param, param._version) for param in model.parameters()]
        shapes = {}
        for name in targets:
            module = model.get_submodule(name)
            require(
                isinstance(module, torch.nn.Linear)
                and module.weight.dtype == torch.bfloat16,
                "Unexpected decoder projection type or precision.",
            )
            out_dim, in_dim = module.weight.shape
            shapes[name] = ((RANK, in_dim), (out_dim, RANK))
        config = LoraConfig(
            r=RANK,
            lora_alpha=32,
            lora_dropout=0.05,
            bias="none",
            init_lora_weights=True,
            target_modules="(?:" + "|".join(re.escape(name) for name in targets) + ")",
        )
        with torch.random.fork_rng(
            devices=[self.device.index] if self.device.type == "cuda" else []
        ):
            torch.random.default_generator.manual_seed(SEED)
            if self.device.type == "cuda":
                torch.cuda.manual_seed(SEED)
            self.model = get_peft_model(model, config)
        self.params = {}
        for name in targets:
            module = model.get_submodule(name)
            for label, shape in zip(("lora_A", "lora_B"), shapes[name], strict=True):
                parameter = getattr(module, label)["default"].weight
                require(
                    tuple(parameter.shape) == shape
                    and parameter.dtype == torch.float32,
                    "Invalid LoRA tensor shape or precision.",
                )
                self.params[f"{name}.{label}.weight"] = parameter
        self._check_trainables()
        self._base_unchanged()
        self.zero = self._current_state()
        require(
            all(
                torch.count_nonzero(tensor).item() == 0
                for key, tensor in self.zero.items()
                if ".lora_B." in key
            ),
            "Initial LoRA contribution is nonzero.",
        )
        self.eos = self.processor.tokenizer.eos_token_id
        require(
            type(self.eos) is int and self.eos >= 0,
            "Pinned tokenizer EOS is unavailable.",
        )
        generation_eos = self.model.generation_config.eos_token_id
        if isinstance(generation_eos, int):
            generation_eos = [generation_eos]
        self.stop_tokens = {self.eos, *(generation_eos or [])}
        self.special_tokens = (
            set(self.processor.tokenizer.all_special_ids) | self.stop_tokens
        )
        self.model.eval()

    def _check_trainables(self):
        trainables = {
            id(param) for param in self.model.parameters() if param.requires_grad
        }
        require(
            trainables == {id(param) for param in self.params.values()},
            "Unexpected trainable parameters.",
        )

    def _base_unchanged(self):
        if any(
            param.requires_grad or param._version != version
            for param, version in self.base_weights
        ):
            self.poisoned = True
        require(not self.poisoned, "Frozen base changed. Restart the model worker.")

    def _current_state(self):
        return {
            key: param.detach().to(device="cpu", copy=True).contiguous()
            for key, param in self.params.items()
        }

    def _bind(self, state):
        self._base_unchanged()
        require(
            set(state) == set(self.params),
            "Adapter does not match the pinned target set.",
        )
        with self.torch.no_grad():
            for key, param in self.params.items():
                tensor = state[key]
                require(
                    tensor.shape == param.shape
                    and tensor.dtype == param.dtype
                    and self.torch.isfinite(tensor).all().item(),
                    "Adapter contains incompatible or non-finite tensors.",
                )
            # No existing slot is reused implicitly. Every tensor is overwritten after full validation.
            for key, param in self.params.items():
                param.copy_(state[key])
                param.grad = None
        self.model.eval()

    def bind_release(self, artifact):
        self._bind(self.load_file(str(artifact), device="cpu"))

    def save_initial(self, path):
        self._bind(self.zero)
        self.save_current(path)

    def save_current(self, path):
        self._base_unchanged()
        self.save_file(self._current_state(), str(path))

    def validate_candidate(self, path, parent=None):
        expected = self._current_state()
        # Switch through another state, then reload and compare every staged tensor.
        if parent is None:
            self._bind(self.zero)
        else:
            self.bind_release(parent)
        self.bind_release(path)
        require(
            all(
                self.torch.equal(parameter.detach().cpu(), expected[key])
                for key, parameter in self.params.items()
            ),
            "Staged adapter did not survive a switch and reload.",
        )
        self._base_unchanged()

    def _inputs(self, view, instruction):
        messages, image = chat_input(view, instruction)
        rendered = self.processor.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True, enable_thinking=False
        )
        # Render the image placeholder before handing only the decoded in-memory image to the processor.
        return self.processor(
            text=[rendered],
            images=[image] if image is not None else None,
            add_special_tokens=False,
            return_tensors="pt",
        )

    def predict(self, view, instruction):
        inputs = self._inputs(view, instruction)
        length = inputs["input_ids"].shape[-1]
        require(0 < length < MAX_SEQUENCE, "View exceeds the model context limit.")
        with self.torch.inference_mode():
            tokens = self.model.generate(
                **inputs.to(self.device),
                do_sample=False,
                max_new_tokens=min(MAX_TARGET, MAX_SEQUENCE - length),
            )
        self._base_unchanged()
        body = decision_tokens(
            tokens[0, length:].tolist(), self.stop_tokens, self.special_tokens
        )
        answer = self.processor.tokenizer.decode(
            body, clean_up_tokenization_spaces=False
        )
        return decision(json_parse(answer.strip()))

    def _render_pair(self, pair, instruction):
        target = decision(pair["target"])
        inputs = self._inputs(pair["input"], instruction)
        prefix = inputs["input_ids"][0].tolist()
        suffix = self.processor.tokenizer.encode(
            safe_prompt(json_bytes(target).decode("utf-8")),
            add_special_tokens=False,
        )
        require(
            not self.special_tokens.intersection(suffix),
            "Teacher target contains model control tokens.",
        )
        suffix.append(self.eos)
        sequence, labels = masked_sequence(prefix, suffix)
        return inputs, sequence, labels, len(suffix)

    def qualify(self, examples, instruction):
        eligible = True
        for pair in examples:
            try:
                self._render_pair(pair, instruction)
            except InputLimit:
                eligible = False
        return eligible

    def compare(self, views, baseline, candidates):
        results = []
        for index, instruction in enumerate((baseline, *candidates)):
            tokens = self.processor.tokenizer.encode(
                safe_prompt(instruction), add_special_tokens=False
            )
            within_limit(
                0 < len(tokens) <= 8192,
                "Instruction exceeds the comparison token limit.",
            )
            predictions = []
            for view in views:
                try:
                    predictions.append(self.predict(view, instruction))
                except WorkerError:
                    self._base_unchanged()
                    predictions.append(None)
            results.append(
                {
                    "id": "baseline" if index == 0 else f"candidate-{index - 1}",
                    "instructions": instruction,
                    "instruction_tokens": len(tokens),
                    "predictions": predictions,
                }
            )
        return results[0], results[1:]

    def _training_example(self, pair, instruction):
        torch = self.torch
        inputs, sequence, labels, count = self._render_pair(pair, instruction)
        inputs["input_ids"] = torch.tensor([sequence], dtype=torch.long)
        inputs["attention_mask"] = torch.ones_like(inputs["input_ids"])
        for key in ("token_type_ids", "mm_token_type_ids"):
            if key in inputs:
                inputs[key] = torch.cat(
                    (inputs[key], inputs[key].new_zeros((1, count))), dim=-1
                )
        return (
            inputs.to(self.device),
            torch.tensor(labels, device=self.device),
            count,
        )

    def train(self, examples, instruction):
        torch = self.torch
        self._base_unchanged()
        self._check_trainables()
        self.model.train()
        params = list(self.params.values())
        optimizer = torch.optim.AdamW(
            params, lr=0.0001, betas=(0.9, 0.999), eps=1e-8, weight_decay=0.01
        )
        order = list(range(len(examples)))
        random.Random(SEED).shuffle(order)
        warmup = max(1, math.ceil(math.ceil(len(order) / 8) * 0.05))
        deadline = time.monotonic() + MAX_TRAIN_SECONDS
        total_tokens = 0
        total_loss = 0.0
        try:
            with torch.random.fork_rng(
                devices=[self.device.index] if self.device.type == "cuda" else []
            ):
                torch.random.default_generator.manual_seed(SEED)
                if self.device.type == "cuda":
                    torch.cuda.manual_seed(SEED)
                for start in range(0, len(order), 8):
                    group_tokens = 0
                    for index in order[start : start + 8]:
                        require(
                            time.monotonic() < deadline,
                            "Training exceeded the active time limit.",
                        )
                        inputs, labels, count = self._training_example(
                            examples[index], instruction
                        )
                        with torch.autocast(
                            device_type=self.device.type, dtype=torch.bfloat16
                        ):
                            logits = self.model(
                                **inputs, use_cache=False, logits_to_keep=count + 1
                            ).logits
                            logits = logits[0, :-1]
                            loss = torch.nn.functional.cross_entropy(
                                logits.float(), labels[-count:], reduction="sum"
                            )
                        require(
                            torch.isfinite(loss).item(),
                            "Training produced a non-finite loss.",
                        )
                        loss.backward()
                        group_tokens += count
                        total_loss += loss.detach().item()
                        del inputs, labels, logits, loss
                    for param in params:
                        require(
                            param.grad is not None,
                            "A selected LoRA projection did not receive a gradient.",
                        )
                        param.grad.div_(group_tokens)
                    torch.nn.utils.clip_grad_norm_(
                        params, max_norm=1.0, error_if_nonfinite=True
                    )
                    optimizer.param_groups[0]["lr"] = 0.0001 * min(
                        1, (start // 8 + 1) / warmup
                    )
                    optimizer.step()
                    optimizer.zero_grad(set_to_none=True)
                    total_tokens += group_tokens
                require(
                    time.monotonic() < deadline,
                    "Training exceeded the active time limit.",
                )
        finally:
            optimizer.zero_grad(set_to_none=True)
            self.model.eval()
            self._base_unchanged()
        require(
            total_tokens > 0 and math.isfinite(total_loss),
            "Training did not produce supervised tokens.",
        )
        return {
            "pairs": len(examples),
            "supervised_tokens": total_tokens,
            "loss": total_loss / total_tokens,
        }
