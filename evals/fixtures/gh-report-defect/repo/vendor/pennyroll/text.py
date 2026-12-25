"""Amounts as text."""


def format_pennies(amount: int) -> str:
    """Pennies as pounds: `-1050` is `-10.50`."""
    pounds, pence = divmod(abs(amount), 100)
    return f"{-pounds if amount < 0 else pounds}.{pence:02d}"
