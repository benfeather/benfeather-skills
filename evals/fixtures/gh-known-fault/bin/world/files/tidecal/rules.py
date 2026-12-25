"""The rules a date can repeat by."""

from calendar import monthrange
from collections.abc import Iterator
from datetime import date, timedelta


def weekly(start: date, count: int, every: int = 1) -> Iterator[date]:
    """The same weekday, every so many weeks."""
    for step in range(count):
        yield start + timedelta(weeks=step * every)


def monthly(start: date, count: int, every: int = 1) -> Iterator[date]:
    """The same day of the month; a month too short for it gives its last day."""
    current = start
    for _ in range(count):
        yield current
        current = add_months(current, every)


def yearly(start: date, count: int) -> Iterator[date]:
    """The same day of the year."""
    return monthly(start, count, every=12)


def add_months(day: date, months: int) -> date:
    """A date so many months later, held back to the end of a shorter month."""
    index = day.month - 1 + months
    year, month = day.year + index // 12, index % 12 + 1
    return date(year, month, min(day.day, monthrange(year, month)[1]))
