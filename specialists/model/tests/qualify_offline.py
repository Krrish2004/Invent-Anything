"""Exercise the offline CUDA backend with local Qwen processor files and random weights."""

import argparse
import base64
import hashlib
import io
import multiprocessing
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ia_model_storage import (
    INDEX,
    UPSTREAM,
    digest,
    json_bytes,
    json_parse,
    projection_targets,
    require,
)


def make_checkpoint(source, base, width):
    import torch
    from safetensors.torch import save_file
    from transformers import Qwen3_5Config, Qwen3_5ForConditionalGeneration

    official = projection_targets(json_parse((source / INDEX).read_bytes()))
    for name in (
        "tokenizer.json",
        "tokenizer_config.json",
        "preprocessor_config.json",
        "video_preprocessor_config.json",
        "chat_template.jinja",
    ):
        shutil.copyfile(source / name, base / name)
    require(
        digest((base / "tokenizer.json").read_bytes()) == UPSTREAM["tokenizer.json"],
        "Tokenizer does not match the pinned revision.",
    )

    config = json_parse((source / "config.json").read_bytes())
    heads = width // 128
    keys = max(1, heads * 2 // 3)
    config["text_config"].update(
        hidden_size=width,
        intermediate_size=width * 3,
        num_attention_heads=heads,
        num_key_value_heads=1,
        head_dim=128,
        linear_key_head_dim=128,
        linear_value_head_dim=128,
        linear_num_key_heads=keys,
        linear_num_value_heads=keys * 2,
        rope_parameters={
            "rope_type": "default",
            "rope_theta": 10000.0,
            "mrope_section": [11, 11, 10],
            "partial_rotary_factor": 0.5,
        },
    )
    config["vision_config"].update(
        hidden_size=128,
        depth=2,
        num_heads=4,
        intermediate_size=256,
        out_hidden_size=width,
    )
    torch.set_num_threads(2)
    torch.manual_seed(42)
    torch.set_default_dtype(torch.bfloat16)
    model = Qwen3_5ForConditionalGeneration(Qwen3_5Config.from_dict(config))
    model.config.save_pretrained(base)
    # Store tied weights once. The constructor checks the complete load report.
    state = dict(model.named_parameters())
    shards = sorted(name for name in UPSTREAM if name.endswith(".safetensors"))
    weights = {key: shards[i % 2] for i, key in enumerate(state)}
    index = {
        "metadata": {"total_size": sum(t.nbytes for t in state.values())},
        "weight_map": weights,
    }
    require(projection_targets(index) == official, "Projection targets differ.")
    for shard in shards:
        save_file(
            {key: state[key] for key in state if weights[key] == shard},
            base / shard,
            metadata={"format": "pt"},
        )
    (base / INDEX).write_bytes(json_bytes(index))


def examples():
    from PIL import Image

    png = io.BytesIO()
    Image.new("RGB", (64, 64), "blue").save(png, format="PNG")
    pairs = [
        {
            "input": {"objective": f"Count to {i}"},
            "target": {"kind": "action", "operation": "count", "arguments": {"n": i}},
        }
        for i in range(10)
    ]
    pairs[0]["input"]["images"] = [
        {
            "media_type": "image/png",
            "data_base64": base64.b64encode(png.getvalue()).decode("ascii"),
        }
    ]
    return pairs


def checksum(backend):
    result = hashlib.sha256()
    for tensor, _ in backend.base_weights:
        require(not tensor.requires_grad, "Base tensor is trainable.")
        result.update(
            tensor.detach().contiguous().view(backend.torch.uint8).cpu().numpy()
        )
    return result.hexdigest()


def exercise(base):
    from ia_model_backend import QwenBackend

    backend = QwenBackend(base)
    torch = backend.torch
    print(type(backend.processor).__name__, torch.cuda.get_device_name(backend.device))
    print("Random base parameters", sum(p.numel() for p, _ in backend.base_weights))
    print("LoRA parameters", sum(p.numel() for p in backend.params.values()))
    before = checksum(backend)
    initial = base / "initial.safetensors"
    candidate = base / "candidate.safetensors"
    backend.save_initial(initial)
    pairs = examples()
    require(backend.qualify(pairs, "fixture"), "Examples exceeded model limits.")
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    start = time.monotonic()
    result = backend.train(pairs, "fixture")
    torch.cuda.synchronize()
    print("Training", result, "seconds", time.monotonic() - start)
    print(
        "Training peak MiB allocated/reserved",
        torch.cuda.max_memory_allocated() // 2**20,
        torch.cuda.max_memory_reserved() // 2**20,
    )
    require(
        any(
            torch.count_nonzero(param).item()
            for name, param in backend.params.items()
            if ".lora_B." in name
        ),
        "Training left the LoRA contribution at zero.",
    )
    backend.save_current(candidate)
    backend.validate_candidate(candidate, initial)
    backend.bind_release(initial)
    require(
        all(torch.equal(p.cpu(), backend.zero[k]) for k, p in backend.params.items()),
        "Initial adapter did not reload.",
    )
    require(checksum(backend) == before, "Frozen base checksum changed.")
    print("Text and PNG training, adapter switch/reload and frozen base passed", before)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "processor", type=Path, help="Pinned processor, config and index directory"
    )
    parser.add_argument("--width", type=int, default=256, choices=range(128, 1665, 128))
    args = parser.parse_args()
    with TemporaryDirectory(prefix="ia-offline-") as directory:
        root = Path(directory)
        base = root / "model"
        base.mkdir()
        for key in ("HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "TRANSFORMERS_CACHE"):
            os.environ.pop(key, None)
        os.environ.update(
            HF_HOME=str(root / "builder-cache"),
            HF_HUB_OFFLINE="1",
            TRANSFORMERS_OFFLINE="1",
            HF_HUB_DISABLE_TELEMETRY="1",
        )
        # Keep Transformers imports and caches from fixture creation out of the loader.
        builder = multiprocessing.get_context("spawn").Process(
            target=make_checkpoint, args=(args.processor, base, args.width)
        )
        builder.start()
        builder.join()
        require(builder.exitcode == 0, "Random checkpoint creation failed.")
        os.environ["HF_HOME"] = str(root / "empty-cache")
        exercise(base)


if __name__ == "__main__":
    main()
