"""Run the README's bounded Pulse example and return the displayed results."""

import json
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from textwrap import dedent


GOAL = "Read one number per line from stdin. Print count and mean as JSON. Reject invalid lines."
REFERENCE = "Synthetic JavaScript reference supplied with this demo."
PARSE = """
    export function parse(text) {
      return text.replace(/\\r?\\n$/, "").split("\\n").map((line, index) => {
        const reading = Number(line);
        if (!line.trim() || !Number.isFinite(reading)) {
          throw new Error(`invalid number on line ${index + 1}`);
        }
        return reading;
      });
    }
"""
SUMMARY = """
    export function summarize(readings) {
      return {
        count: readings.length,
        mean: readings.reduce((total, reading) => total + reading, 0) / readings.length,
      };
    }
"""
MAIN = """
    import { readFileSync } from "node:fs";
    import { parse } from "./parse.mjs";
    import { summarize } from "./summary.mjs";

    try {
      console.log(JSON.stringify(summarize(parse(readFileSync(0, "utf8")))));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
"""
TESTS = {
    "parse": """
        import assert from "node:assert/strict";
        import { test } from "node:test";
        import { parse } from "../src/parse.mjs";

        test("reads one number per line", () => assert.deepEqual(parse("3\\n6\\n9\\n"), [3, 6, 9]));
        test("identifies an invalid line", () => {
          assert.throws(() => parse("3\\nx"), /line 2/);
          assert.throws(() => parse("3\\n\\n"), /line 2/);
        });
    """,
    "summary": """
        import assert from "node:assert/strict";
        import { test } from "node:test";
        import { summarize } from "../src/summary.mjs";

        test("computes count and mean", () => {
          assert.deepEqual(summarize([3, 6, 9]), { count: 3, mean: 6 });
        });
    """,
    "cli": """
        import assert from "node:assert/strict";
        import { spawnSync } from "node:child_process";
        import { test } from "node:test";

        function pulse(input) {
          return spawnSync(process.execPath, ["src/pulse.mjs"], { input, encoding: "utf8" });
        }

        test("prints count and mean on stdout", () => {
          const result = pulse("3\\n6\\n9\\n");
          assert.equal(result.status, 0);
          assert.deepEqual(JSON.parse(result.stdout), { count: 3, mean: 6 });
        });

        test("rejects invalid input with a useful error", () => {
          const result = pulse("3\\nx\\n");
          assert.equal(result.status, 1);
          assert.equal(result.stdout, "");
          assert.match(result.stderr, /invalid number on line 2/);
        });
    """,
}


def write_source(path, source):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(dedent(source).lstrip(), encoding="utf-8")


def capture(work, ia_entry):
    if not __debug__:
        raise SystemExit("Run Python without -O to check the Pulse results.")
    workspace = work / "pulse"
    home = work / "home"
    workspace.mkdir()
    home.mkdir()
    environment = {"HOME": str(home), "PATH": os.environ["PATH"], "LC_ALL": "C.UTF-8"}

    def run(*args, input_text=None, expected_exit=0):
        result = subprocess.run(
            args,
            cwd=workspace,
            env=environment,
            input=input_text,
            text=True,
            capture_output=True,
            timeout=45,
            check=False,
        )
        if result.returncode != expected_exit:
            raise RuntimeError(
                f"{args!r} exited {result.returncode}\n{result.stderr}\n{result.stdout}"
            )
        return result

    def ia(command, *args):
        return json.loads(
            run("node", ia_entry, command, *args, "--format", "json").stdout
        )

    def request(command, request_file=None, **fields):
        data = json.dumps({"workspace": str(workspace), **fields})
        if request_file is None:
            return ia(command, data)
        path = workspace / "requests" / request_file
        path.parent.mkdir(exist_ok=True)
        path.write_text(data, encoding="utf-8")
        return ia(command, str(path.relative_to(workspace)))

    version = run("node", ia_entry, "--version").stdout.strip()
    reference_dir = work / "reference"
    # A distinct, pre-existing example mechanism for the bounded research step.
    write_source(
        reference_dir / "statistics.mjs",
        """
        export function readings(text) {
          const rows = text.replace(/\\r?\\n$/, "").split("\\n");
          const values = rows.map((row) => Number(row));
          if (rows.some((row, i) => !row.trim() || !Number.isFinite(values[i]))) {
            throw new Error("expected finite readings");
          }
          return { count: values.length, mean: values.reduce((a, b) => a + b, 0) / values.length };
        }
        """,
    )
    bundle = workspace / "reference.json"
    run(
        "node",
        ia_entry,
        "research",
        "analyze-javascript-application",
        "../reference",
        "--detail",
        "summary",
        "--evidence_output",
        bundle.name,
        "--format",
        "json",
    )
    records = json.loads(bundle.read_text(encoding="utf-8"))["records"]
    record = next(
        item
        for item in records
        if item["operation"] == "analyze_javascript_application"
    )
    source = {
        "basis": "derived",
        "reference": REFERENCE,
        "evidence_id": record["evidence_id"],
    }

    request("start-invention", name="Pulse", goal=GOAL, architecture_first=True)

    def record_knowledge(node_id, what_it_is, what_it_does, how_it_works):
        request(
            "record-invention-knowledge",
            node_id=node_id,
            what_it_is=what_it_is,
            what_it_does=what_it_does,
            how_it_works=how_it_works,
            evidence_bundle=str(bundle),
            sources=[source],
        )

    def decide(node_id, **decision):
        return request("decide-invention-node", node_id=node_id, decision=decision)

    record_knowledge(
        "1", "A stdin statistics CLI", GOAL, "Parse one number per line, then reduce."
    )
    decide(
        "1",
        kind="split",
        glue="Read stdin, parse readings, compute summary, and print JSON.",
        children=[
            {
                "title": "Parse readings",
                "goal": "Read one number per line and reject malformed input.",
            },
            {
                "title": "Compute summary",
                "goal": "Return the count and arithmetic mean.",
            },
        ],
    )
    record_knowledge(
        "1.1",
        "A finite-number parser",
        "Parse readings from stdin.",
        "Split on line breaks, convert each line and reject blank or non-finite readings.",
    )
    decide(
        "1.1",
        kind="buildable",
        interface="parse(text): number[]",
        approach="Convert each line to a finite reading and report the invalid line number.",
        test_plan="Read known numbers and reject an invalid line.",
        estimated_loc=15,
        files=["src/parse.mjs"],
    )
    record_knowledge(
        "1.2",
        "A numerical summary",
        "Return count and mean.",
        "Sum the readings and divide the total by the number of readings.",
    )
    design = decide(
        "1.2",
        kind="buildable",
        interface="summarize(readings): { count, mean }",
        approach="Count readings and use a running sum to compute their arithmetic mean.",
        test_plan="Check the count and mean of three known readings.",
        estimated_loc=12,
        files=["src/summary.mjs"],
    )
    architecture = ia("inspect-invention", ".", "--view", "architecture")
    assert architecture["architecture"]["ready"], architecture
    assert record["evidence_id"] in architecture["architecture"]["markdown"], (
        architecture
    )
    assert design["ready_to_build"] == ["1.1", "1.2"], design

    builds = []
    for node, name, filename, code in (
        ("1.1", "parse", "parse.mjs", PARSE),
        ("1.2", "summary", "summary.mjs", SUMMARY),
        ("1", "cli", "pulse.mjs", MAIN),
    ):
        test_path = f"test/{name}.test.mjs"
        write_source(workspace / test_path, TESTS[name])
        write_source(workspace / "src" / filename, code)
        submitted = request(
            "submit-invention-build",
            request_file=f"{name}.json",
            node_id=node,
            files=[f"src/{filename}"],
            test_files=[test_path],
            test_command=["node", "--test", test_path],
        )
        build = submitted["build"]
        assert build["passed"], submitted
        builds.append((node, build["passed"]))

    tests = run(
        "node",
        "--test",
        "--test-reporter=spec",
        *[f"test/{name}.test.mjs" for name in TESTS],
    ).stdout
    passing = int(re.search(r"^ℹ pass (\d+)$", tests, re.MULTILINE)[1])
    failing = int(re.search(r"^ℹ fail (\d+)$", tests, re.MULTILINE)[1])
    assert (passing, failing) == (5, 0), tests
    verified = request("verify-invention", request_file="verify.json")
    assert verified["phase"] == "complete" and verified["verification"]["ok"], verified
    valid = run("node", "src/pulse.mjs", input_text="3\n6\n9\n")
    invalid = run("node", "src/pulse.mjs", input_text="3\nx\n", expected_exit=1)
    assert json.loads(valid.stdout) == {"count": 3, "mean": 6}, valid.stdout
    assert invalid.stderr.strip() == "invalid number on line 2", invalid.stderr
    return {
        "architecture": architecture,
        "builds": builds,
        "evidence_id": record["evidence_id"],
        "operation": record["operation"],
        "passing": passing,
        "failing": failing,
        "verified": verified,
        "output": valid.stdout.strip(),
        "invalid_output": invalid.stderr.strip(),
        "version": version,
    }


if __name__ == "__main__":
    launcher = Path(__file__).resolve().parents[3] / "scripts" / "ia.mjs"
    with TemporaryDirectory(prefix="ia-pulse-") as directory:
        result = capture(Path(directory), launcher)
        print(f"IA {result['version']} · {result['operation']}")
        print(f"Evidence {result['evidence_id']}")
        print(f"{len(result['builds'])} builds · {result['passing']} tests passed")
        print(f"Ledger verified: {result['verified']['verification']['ok']}")
        print(result["output"])
        print(result["invalid_output"])
