#!/usr/bin/env python3
"""Regenerate the Pulse screenshots, silent MP4 and GIF from fresh CLI output.

Requires a built IA checkout with its embedded REA runtime, Node.js,
Python 3.10+, FFmpeg (libx264), librsvg, Inter and DejaVu Sans Mono.
Run from the IA root.

    python3 -B docs/media/source/render-pulse.py

The run uses a temporary HOME, synthetic reference and workspace. The display
extracts selected values from CLI JSON, abbreviates the REA evidence ID, and
adds captions and illustrative thumbnails rendered by the bundled Sculta CLI.
"""

import argparse
from base64 import b64encode
from functools import partial
from html import escape
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from pulse_capture import capture


WIDTH, HEIGHT = 1440, 810
PAPER = "#f1f5f8"
NAVY = "#112b43"
TEAL = "#12686b"
ORANGE = "#f16b20"
MUTED = "#465e73"
TERMINAL = "#101e2b"
TERMINAL_TEXT = "#e4edf6"
TERMINAL_MUTED = "#aec1d4"
TERMINAL_GREEN = "#8de3c9"
TERMINAL_AMBER = "#ffb98c"
MONO = "DejaVu Sans Mono"
STEPS = ("Reference", "Architecture", "Build", "Verify")


def label(
    text, x, y, size, *, color=NAVY, font="Inter", weight=400, spacing=0, anchor="start"
):
    return (
        f'<text x="{x}" y="{y}" fill="{color}" font-family="{font}" '
        f'font-size="{size}" font-weight="{weight}" letter-spacing="{spacing}" '
        f'text-anchor="{anchor}" xml:space="preserve">{escape(str(text))}</text>'
    )


def panel(step, title, caption, stat, stat_caption, version, lines, thumbnail):
    frame = [
        f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
        f'width="{WIDTH}" height="{HEIGHT}">',
        f'<rect width="100%" height="100%" fill="{PAPER}"/>',
        '<path d="M48 121h1344 M48 716h1344" stroke="#c3d0dd" stroke-width="1.5"/>',
        f'<path d="M48 87l13-25h9L57 87zm14 0 13-25h9L71 87z" fill="{ORANGE}"/>',
        label("Invent Anything", 105, 85, 30, weight=700, spacing=-1),
        label(
            "PULSE  /  CLI WALKTHROUGH",
            1392,
            84,
            19,
            color=MUTED,
            font=MONO,
            anchor="end",
        ),
        '<svg x="48" y="149" width="164" height="152" viewBox="0 31 480 449" '
        'overflow="hidden">',
        f'<image width="480" height="480" xlink:href="data:image/png;base64,{thumbnail}"/>',
        "</svg>",
        label(title[0], 48, 363, 55, weight=700, spacing=-2),
        label(title[1], 48, 422, 55, weight=700, spacing=-2),
        *[
            label(line, 50, 470 + index * 32, 25, color=MUTED)
            for index, line in enumerate(caption)
        ],
        '<path d="M50 557h343" stroke="#c3d0dd" stroke-width="1.5"/>',
        label(stat, 48, 618, 48, color=TEAL, weight=700, spacing=-2),
        label(stat_caption, 50, 653, 22, color=MUTED),
        '<rect x="445" y="155" width="947" height="519" rx="16" fill="#c5d1dd"/>',
        f'<rect x="440" y="149" width="952" height="519" rx="16" fill="{TERMINAL}"/>',
        '<path d="M440 204h952" stroke="#31475b" stroke-width="1.5"/>',
        '<circle cx="468" cy="177" r="4" fill="#f16b20"/>',
        label("pulse/", 486, 184, 20, color=TERMINAL_TEXT, font=MONO),
        label(
            f"CLI OUTPUT EXCERPTS  /  IA {version}",
            1362,
            184,
            17,
            color=TERMINAL_MUTED,
            font=MONO,
            anchor="end",
        ),
    ]
    for y, content, style in lines:
        color = {
            "command": TERMINAL_AMBER,
            "output": TERMINAL_TEXT,
            "data": TERMINAL_GREEN,
            "comment": TERMINAL_MUTED,
        }[style]
        x = 469 if style == "command" else 492
        frame.append(label(content, x, y, 21, color=color, font=MONO))
    for index, name in enumerate(STEPS):
        x = 48 + index * 342
        active = index == step
        if active:
            frame.append(f'<path d="M{x} 716h314" stroke="{TEAL}" stroke-width="4"/>')
        frame.append(
            label(
                name,
                x + 2,
                764,
                23,
                color=TEAL if active else MUTED,
                weight=700 if active else 400,
            )
        )
    return "\n".join((*frame, "</svg>"))


def make_scenes(result):
    version = result["version"]
    architecture = result["architecture"]
    design = architecture["architecture"]
    ready_nodes = architecture["ready_to_build"]
    next_step = design["next"]
    verification = result["verified"]["verification"]

    def shown_json(value):
        return json.dumps(value, ensure_ascii=False)

    architecture_lines = [
        (249, "$ ia inspect-invention . --view architecture", "command"),
        (299, f"revision              {architecture['revision']}", "output"),
        (331, f"architecture.ready    {shown_json(design['ready'])}", "data"),
        (363, f"ready_to_build        {shown_json(ready_nodes)}", "data"),
        (414, "1.1  Parse readings     →  number[]", "output"),
        (446, "1.2  Compute summary    →  { count, mean }", "output"),
        (500, f"evidence              {result['evidence_id'][:22]}…", "comment"),
        (
            532,
            f"next                  {next_step['action']} node {next_step['node_id']}",
            "data",
        ),
    ]
    verify_lines = [
        (244, "$ node --test test/*.test.mjs", "command"),
        (276, f"pass {result['passing']}   fail {result['failing']}", "data"),
        (334, "$ ia verify-invention requests/verify.json", "command"),
        (
            366,
            f"phase: {result['verified']['phase']}   problems: {shown_json(verification['problems'])}",
            "data",
        ),
        (424, r"$ printf '3\n6\n9\n' | node src/pulse.mjs", "command"),
        (456, result["output"], "data"),
        (514, r"$ printf '3\nx\n' | node src/pulse.mjs", "command"),
        (546, result["invalid_output"], "output"),
    ]
    reference_lines = [
        (
            249,
            "$ ia research analyze-javascript-application ../reference \\",
            "command",
        ),
        (281, "  --detail summary --evidence_output reference.json", "command"),
        (338, "source              statistics.mjs", "output"),
        (370, f"operation           {result['operation']}", "output"),
        (402, f"evidence_id         {result['evidence_id'][:22]}…", "data"),
        (470, "Reference mechanism", "comment"),
        (509, "Split lines, parse finite numbers, reduce to a mean.", "output"),
    ]
    build_lines = []
    for index, ((node, passed), file) in enumerate(
        zip(result["builds"], ("parse", "summary", "cli"), strict=True)
    ):
        y = 249 + index * 114
        build_lines.append(
            (y, f"$ ia submit-invention-build requests/{file}.json", "command")
        )
        build_lines.append(
            (y + 34, f"node {node}   build.passed: {shown_json(passed)}", "data")
        )

    return [
        (
            "reference",
            5,
            partial(
                panel,
                0,
                ("Research the", "mechanism"),
                ("Read stdin and print the", "count and mean as JSON."),
                "REA evidence",
                "Synthetic JavaScript reference",
                version,
            ),
            reference_lines,
        ),
        (
            "architecture",
            6,
            partial(
                panel,
                1,
                ("Inspect the", "architecture"),
                (
                    "The design connects two",
                    "modules to the reference",
                    "before either module builds.",
                ),
                f"{len(ready_nodes)} modules",
                "Ready to build",
                version,
            ),
            architecture_lines,
        ),
        (
            "build",
            5,
            partial(
                panel,
                2,
                ("Build and", "integrate"),
                (
                    "Submit the parser and",
                    "summary, then test their",
                    "integration through the CLI.",
                ),
                f"{len(result['builds'])} submissions",
                "Passed the submitted tests",
                version,
            ),
            build_lines,
        ),
        (
            "terminal",
            7,
            partial(
                panel,
                3,
                ("Verify the", "result"),
                (
                    "Check the ledger, then run",
                    "the CLI with valid and",
                    "invalid input.",
                ),
                f"{result['passing']} tests passed",
                "Pulse returns count 3, mean 6",
                version,
            ),
            verify_lines,
        ),
    ]


def render_thumbnails(work, ia_entry):
    source = Path(__file__).resolve().parent
    thumbnails = {}
    for name, model in (
        ("reference", "lens"),
        ("architecture", "core"),
        ("build", "drive"),
        ("terminal", "product"),
    ):
        preview = work / f"{model}.png"
        subprocess.run(
            [
                "node",
                ia_entry,
                "sculta",
                "eval",
                "--strict",
                "--scene",
                "--view",
                "iso",
                "--size",
                "480",
                "--render",
                preview,
                source / f"{model}.sculta",
            ],
            stdout=subprocess.DEVNULL,
            check=True,
        )
        thumbnails[name] = b64encode(preview.read_bytes()).decode("ascii")
    return thumbnails


def render_frames(scenes, thumbnails):
    for name, seconds, render, lines in scenes:
        # Reveal prior output alongside the next typed command. Keep final
        # frames on screen long enough to read each selection at README width.
        commands = [
            index for index, (_, line, _) in enumerate(lines) if line.startswith("$ ")
        ]
        for index, command in enumerate(commands):
            end = command + 1
            if end < len(lines) and lines[end][1].startswith("  --"):
                end += 1
            yield f"{name}-step-{index}", 0.45, render(lines[:end], thumbnails[name])
        yield name, seconds - 0.45 * len(commands), render(lines, thumbnails[name])


def encode(work, scenes, thumbnails):
    timeline = ["ffconcat version 1.0"]
    for name, seconds, svg in render_frames(scenes, thumbnails):
        svg_path = work / f"{name}.svg"
        svg_path.write_text(svg, encoding="utf-8")
        subprocess.run(
            ["rsvg-convert", svg_path, "-o", work / f"{name}.png"], check=True
        )
        timeline.extend([f"file '{name}.png'", f"duration {seconds}"])
    timeline.append(f"file '{scenes[-1][0]}.png'")
    concat = work / "timeline.ffconcat"
    concat.write_text("\n".join(timeline) + "\n", encoding="utf-8")
    common = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-y",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        str(concat),
        "-t",
        str(sum(seconds for _, seconds, _, _ in scenes)),
        "-an",
    ]
    subprocess.run(
        [
            *common,
            "-vf",
            "fps=24,format=yuv420p",
            "-c:v",
            "libx264",
            "-crf",
            "18",
            "-movflags",
            "+faststart",
            work / "demo.mp4",
        ],
        check=True,
    )
    subprocess.run(
        [
            *common,
            "-filter_complex_threads",
            "1",
            "-filter_complex",
            "fps=8,scale=1280:-1:flags=lanczos,split[a][b];"
            "[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
            "-loop",
            "0",
            work / "demo.gif",
        ],
        check=True,
    )


def main():
    root = Path(__file__).resolve().parents[3]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=root / "docs/media")
    args = parser.parse_args()

    with TemporaryDirectory(prefix="ia-pulse-") as tmp:
        work = Path(tmp)
        ia_entry = root / "scripts/ia.mjs"
        result = capture(work, ia_entry)
        encode(work, make_scenes(result), render_thumbnails(work, ia_entry))
        args.output.mkdir(parents=True, exist_ok=True)
        for filename in ("architecture.png", "terminal.png", "demo.mp4", "demo.gif"):
            shutil.copyfile(work / filename, args.output / filename)
        print(
            f"Rendered Pulse from IA {result['version']}: {result['passing']} passing tests."
        )


if __name__ == "__main__":
    main()
