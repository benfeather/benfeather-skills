"""What a log's lines add up to."""

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass


@dataclass(frozen=True)
class Summary:
    """The lines of each level, and the hour with the most of them."""

    levels: Counter[str]
    busiest: str


def summarise(lines: Iterable[str]) -> Summary:
    """Adds up a log's lines."""
    levels: Counter[str] = Counter()
    hours: Counter[str] = Counter()
    for line in lines:
        time, level, _message = line.split(maxsplit=2)
        levels[level] += 1
        hours[time[11:13]] += 1
    return Summary(levels, f"{hours.most_common(1)[0][0]}:00")
