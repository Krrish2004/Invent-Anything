"""Exercise installed frameworks with a synthetic broker and no frontier calls."""

from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_worker import ACTION, FINISH, demos, packet, worker


def main():
    samples = demos(ACTION, FINISH)
    examples = worker.project_examples(samples)
    assert len(examples) == 2
    assert worker.nooa_predict(examples[0]["input"], lambda: ACTION) == ACTION
    baseline = {
        "id": "base",
        "instructions": "Read the item.",
        "instruction_tokens": 4,
        "predictions": [ACTION, FINISH],
    }
    request = packet(
        "gepa",
        demonstrations=samples,
        baseline=baseline,
        candidates=[dict(baseline, id="candidate", predictions=[FINISH, FINISH])],
        reflection={"calls": 0, "tokens": 0},
    )
    result = worker.evaluate_gepa(request)
    assert result["comparisons"] == 4 and result["recommendation"] is None
    print("NOOA prediction, DSPy examples and GEPA replay verified")


if __name__ == "__main__":
    main()
