#!/usr/bin/env python3
"""Run two shell commands alternately and compare them.

Each side runs --runs times, interleaved A, B, A, B, so warm-up and drift favour neither.
By default the measure is wall-clock seconds. With --metric, it is the number on the last
line of the command's stdout. A run that exits non-zero, or prints no number under --metric,
counts as failed and is left out of the statistics.

Usage: ab.py [--runs N] [--metric] [--labels A B] CMD_A CMD_B
Exit status: 0 when every run succeeded, 1 when any failed, 2 on bad usage.
"""

import argparse
import statistics
import subprocess
import sys
import time
from dataclasses import dataclass, field


@dataclass
class Side:
    label: str
    command: str
    values: list[float] = field(default_factory=list[float])
    failed: int = 0


def measure(command: str, metric: bool) -> float | None:
    """Run one command once and return its measure, or None when the run failed."""
    start = time.perf_counter()
    result = subprocess.run(
        ["sh", "-c", command], capture_output=True, text=True, check=False
    )
    elapsed = time.perf_counter() - start
    if result.returncode != 0:
        return None
    if not metric:
        return elapsed
    lines = [line for line in result.stdout.splitlines() if line.strip()]
    try:
        return float(lines[-1].split()[-1])
    except (IndexError, ValueError):
        return None


def summary(side: Side) -> str:
    if not side.values:
        return f"{side.label:<8} ok 0  failed {side.failed}"
    median = statistics.median(side.values)
    low, high = min(side.values), max(side.values)
    return (
        f"{side.label:<8} ok {len(side.values)}  failed {side.failed}  "
        f"median {median:.6g}  range {low:.6g} to {high:.6g}"
    )


def verdict(a: Side, b: Side) -> str:
    if not a.values or not b.values:
        return "verdict: inconclusive, a side has no successful runs"
    if max(a.values) < min(b.values) or max(b.values) < min(a.values):
        change = (
            statistics.median(b.values) - statistics.median(a.values)
        ) / statistics.median(a.values)
        return f"verdict: ranges separate, {b.label} median is {change:+.1%} against {a.label}"
    return "verdict: ranges overlap, no measurable difference at this run count"


class Args(argparse.Namespace):
    runs: int = 5
    metric: bool = False
    labels: tuple[str, str] = ("A", "B")
    command_a: str = ""
    command_b: str = ""


def main() -> int:
    parser = argparse.ArgumentParser(description="Run two shell commands alternately.")
    _ = parser.add_argument(
        "--runs", type=int, default=5, help="runs per side (default 5)"
    )
    _ = parser.add_argument(
        "--metric", action="store_true", help="read the number on stdout's last line"
    )
    _ = parser.add_argument("--labels", nargs=2, default=["A", "B"], metavar=("A", "B"))
    _ = parser.add_argument("command_a")
    _ = parser.add_argument("command_b")
    args = parser.parse_args(namespace=Args())
    runs, metric, labels = args.runs, args.metric, args.labels
    if runs < 1:
        parser.error("--runs must be at least 1")

    sides = [Side(labels[0], args.command_a), Side(labels[1], args.command_b)]
    for _round in range(runs):
        for side in sides:
            value = measure(side.command, metric)
            if value is None:
                side.failed += 1
            else:
                side.values.append(value)

    unit = "metric" if metric else "seconds"
    print(f"{runs} runs per side, interleaved, measure: {unit}")
    for side in sides:
        print(summary(side))
    print(verdict(sides[0], sides[1]))
    return 1 if any(side.failed for side in sides) else 0


if __name__ == "__main__":
    sys.exit(main())
