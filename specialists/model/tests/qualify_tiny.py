"""Exercise the production LoRA path on random tiny tensors. Never load a checkpoint."""

from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import os

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import torch
from safetensors.torch import save_file, load_file
from transformers import Qwen3_5ForConditionalGeneration, Qwen3_5Config, BatchEncoding
from ia_model_backend import QwenBackend, check_dependency_versions
from ia_model_storage import UPSTREAM, projection_targets


class FixtureProcessor:
    eos_token_id = 2
    all_special_ids = [0, 1, 2]

    @property
    def tokenizer(self):
        return self

    def apply_chat_template(self, messages, **kwargs):
        return "synthetic prompt"

    def encode(self, text, **kwargs):
        return [3 + ord(c) % 56 for c in text]

    def __call__(self, **kwargs):
        ids = torch.tensor([[1, 7, 12, 55, 11]])
        return BatchEncoding({"input_ids": ids, "attention_mask": torch.ones_like(ids)})


def main():
    check_dependency_versions()
    torch.set_num_threads(2)
    torch.manual_seed(42)
    config = Qwen3_5Config(
        text_config=dict(
            hidden_size=32,
            intermediate_size=48,
            num_hidden_layers=32,
            num_attention_heads=2,
            num_key_value_heads=1,
            head_dim=16,
            vocab_size=64,
            linear_key_head_dim=16,
            linear_value_head_dim=16,
            linear_num_key_heads=1,
            linear_num_value_heads=2,
            eos_token_id=2,
            rope_parameters={
                "rope_type": "default",
                "rope_theta": 10000.0,
                "mrope_section": [1, 1, 1],
                "partial_rotary_factor": 0.5,
            },
        ),
        vision_config=dict(
            hidden_size=32,
            depth=1,
            num_heads=2,
            intermediate_size=48,
            out_hidden_size=32,
            num_position_embeddings=64,
        ),
        image_token_id=60,
        video_token_id=61,
        vision_start_token_id=62,
        vision_end_token_id=63,
    )
    model = Qwen3_5ForConditionalGeneration(config).to(torch.bfloat16)
    shards = sorted(name for name in UPSTREAM if name.endswith(".safetensors"))
    targets = projection_targets(
        {"weight_map": {k: shards[i % 2] for i, k in enumerate(model.state_dict())}}
    )
    backend = QwenBackend.__new__(QwenBackend)
    backend.torch = torch
    backend.device = torch.device("cpu")
    backend.processor = FixtureProcessor()
    backend.poisoned = False
    backend.load_file = load_file
    backend.save_file = save_file
    frozen = [(p, p.detach().clone()) for p in model.parameters()]
    backend._configure_adapter(model, targets)
    assert len(backend.params) == 352
    pairs = [
        {
            "input": {"objective": "count"},
            "target": {"kind": "action", "operation": "count", "arguments": {"n": i}},
        }
        for i in range(10)
    ]
    with TemporaryDirectory() as directory:
        initial = Path(directory) / "zero.safetensors"
        candidate = Path(directory) / "new.safetensors"
        backend.save_initial(initial)
        assert backend.qualify(pairs, "fixture")
        result = backend.train(pairs, "fixture")
        assert any(
            torch.count_nonzero(p).item()
            for name, p in backend.params.items()
            if ".lora_B." in name
        )
        assert all(torch.equal(p, prior) and not p.requires_grad for p, prior in frozen)
        backend.save_current(candidate)
        backend.validate_candidate(candidate, initial)
        backend.bind_release(initial)
        assert all(
            torch.equal(p, backend.zero[name]) for name, p in backend.params.items()
        )
        print(
            len(targets), "projections, frozen base and adapter reload verified", result
        )


if __name__ == "__main__":
    main()
