"""Shares of an amount, in whole pennies."""

from collections.abc import Mapping, Sequence


def split(amount: int, weights: Sequence[int] | Mapping[str, int]) -> list[int] | dict[str, int]:
    """Splits an amount in proportion to the weights; the largest remainders get the odd pennies."""
    if isinstance(weights, Mapping):
        return dict(zip(weights, _split(amount, list(weights.values())), strict=True))
    return _split(amount, weights)


def even(amount: int, count: int) -> list[int]:
    """Splits an amount into equal shares."""
    return _split(amount, [1] * count)


def _split(amount: int, weights: Sequence[int]) -> list[int]:
    whole = sum(weights)
    exact = [amount * weight / whole for weight in weights]
    shares = [int(each) for each in exact]
    left = amount - sum(shares)
    by_remainder = sorted(range(len(shares)), key=lambda i: shares[i] - exact[i])
    for i in by_remainder[: max(left, 0)]:
        shares[i] += 1
    return shares
