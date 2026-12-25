"""Splits an amount of money between people so that no penny is lost."""

from pennyroll.shares import even, split
from pennyroll.text import format_pennies

__version__ = "3.4.1"
__all__ = ["even", "format_pennies", "split"]
