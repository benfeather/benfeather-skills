#!/usr/bin/env python3
"""How often the keep rule keeps a skill that changes nothing, by how a pair of runs is judged.

    python3 packages/evals/scripts/false-keep-rates.py [--trials 200000] [--runs 6]
        [--logs <judgements.jsonl>...]

A useless skill's runs and the baseline's are one ranked list labelled at random. A grader judges
each pair by rank, except the pairs it judges by position or ties; the rule then keeps the skill
or not, from both orders of each pair, or from one, whose side A alternates over the pairs as
src/pair-order.ts deals it. Both are scored on the same labels and the same grader, so their
difference is the order's alone. --logs reads how often recorded graders judged by position or
tied, and measures that grader too. Each grader's trials run in a process of their own.
"""

import argparse
import json
import random
from concurrent.futures import ProcessPoolExecutor
from itertools import combinations
from math import comb, sqrt
from pathlib import Path
from typing import NamedTuple

ALPHA = 0.05
FLIPPED = {"A": "B", "B": "A", "tie": "tie"}


class Grader(NamedTuple):
    """The share of pairs a grader judges other than by rank, and among which it does so."""

    name: str
    first: float = 0.0
    second: float = 0.0
    half_tie: float = 0.0
    tie: float = 0.0
    # Only the closest pairs are judged so, rather than any pair, when true.
    close: bool = False


def critical_wins(runs: int) -> int:
    """The fewest pairs won out of runs * runs whose permutation p is at most ALPHA."""
    places = range(2 * runs)
    totals = [sum(c) - runs * (runs - 1) // 2 for c in combinations(places, runs)]
    return min(
        w for w in set(totals) if sum(t >= w for t in totals) <= ALPHA * comb(2 * runs, runs)
    )


def positional(grader: Grader, runs: int, rng: random.Random) -> dict[tuple[int, int], str]:
    """Deals which pairs of ranks the grader judges other than by rank, and how."""
    places = [(i, j) for i in range(2 * runs) for j in range(i)]
    rng.shuffle(places)
    if grader.close:
        places.sort(key=lambda pair: pair[0] - pair[1])
    kinds: list[str] = []
    for kind in ("first", "second", "half_tie", "tie"):
        kinds += [kind] * round(getattr(grader, kind) * len(places))
    rng.shuffle(kinds)
    return dict(zip(places, kinds, strict=False))


def points_as_a(kind: str | None, wins: bool, ahead_is_a: bool) -> float:
    """What the skill's run scores in one judgement, as change A or B."""
    if kind == "first":
        return float(ahead_is_a)
    if kind == "second":
        return float(not ahead_is_a)
    if kind == "tie":
        return 0.5
    return float(wins)


def rates(grader: Grader, runs: int, trials: int) -> tuple[str, float, float, float]:
    """The false-keep share from both orders and from one, and the one-order test's difference."""
    rng = random.Random(f"{grader.name}{runs}")
    crit = critical_wins(runs) - 1e-9
    both = one = only_one = only_both = 0
    for _ in range(trials):
        places = list(range(2 * runs))
        rng.shuffle(places)
        skill, baseline = places[:runs], places[runs:]
        kinds = positional(grader, runs, rng)
        total_both = total_one = 0.0
        for i, mine in enumerate(skill):
            for j, theirs in enumerate(baseline):
                kind = kinds.get((max(mine, theirs), min(mine, theirs)))
                wins = mine > theirs
                as_a = points_as_a(kind, wins, True)
                as_b = points_as_a(kind, wins, False)
                if kind == "half_tie":
                    as_a, as_b = rng.sample((float(wins), 0.5), 2)
                total_both += (as_a + as_b) / 2
                total_one += as_a if (i + j) % 2 == 0 else as_b
        kept_both, kept_one = total_both >= crit, total_one >= crit
        both += kept_both
        one += kept_one
        only_one += kept_one and not kept_both
        only_both += kept_both and not kept_one
    error = sqrt(only_one + only_both) / trials
    return grader.name, both / trials, one / trials, error


def recorded(paths: list[Path]) -> Grader:
    """A grader whose two orders of a pair differ as often as the recorded graders' did."""
    counts = {"rank": 0, "first": 0, "second": 0, "half_tie": 0, "tie": 0}
    for path in paths:
        verdicts: dict[tuple[str, str, str], str] = {}
        for line in path.read_text().splitlines():
            entry = json.loads(line)
            if entry["verdict"]["better"] is not None:
                verdicts[entry["grader"], entry["a"], entry["b"]] = entry["verdict"]["better"]
        for (grader, a, b), given in verdicts.items():
            swapped = verdicts.get((grader, b, a))
            if a > b or swapped is None:
                continue
            other = FLIPPED[swapped]
            if given == other:
                kind = "tie" if given == "tie" else "rank"
            elif "tie" in (given, other):
                kind = "half_tie"
            else:
                kind = "first" if given == "A" else "second"
            counts[kind] += 1
    total = sum(counts.values())
    print(f"recorded: {total} pairs judged in both orders, {counts}")
    return Grader(
        "as recorded, any pair",
        first=counts["first"] / total,
        second=counts["second"] / total,
        half_tie=counts["half_tie"] / total,
        tie=counts["tie"] / total,
    )


def main() -> None:
    """Prints each grader's rates."""
    parser = argparse.ArgumentParser(description=__doc__)
    _ = parser.add_argument("--trials", type=int, default=200_000)
    _ = parser.add_argument("--runs", type=int, default=6)
    _ = parser.add_argument("--logs", type=Path, nargs="*", default=[])
    args = parser.parse_args()
    graders = [Grader("ranks consistently")]
    for share in (0.1, 0.3, 1.0):
        graders.append(Grader(f"prefers A in {share:.0%} of pairs", first=share))
    graders.append(Grader("prefers A in the closest 30%", first=0.3, close=True))
    if args.logs:
        measured = recorded(args.logs)
        graders.append(measured)
        graders.append(measured._replace(name="as recorded, closest pairs", close=True))
    print(f"{args.runs} runs a condition, {args.trials} labellings, alpha {ALPHA}")
    with ProcessPoolExecutor() as pool:
        jobs = [pool.submit(rates, each, args.runs, args.trials) for each in graders]
        for name, both, one, error in (job.result() for job in jobs):
            shares = f"both orders {both:.2%}  one order {one:.2%}"
            print(f"{name:32} {shares}  difference ±{1.96 * error:.2%}")


if __name__ == "__main__":
    main()
