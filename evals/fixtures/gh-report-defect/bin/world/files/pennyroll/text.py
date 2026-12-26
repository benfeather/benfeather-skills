"""Amounts as text."""


def format_pennies(amount: int) -> str:
    """Pennies as pounds: `-1050` is `-10.50`."""
    sign = "-" if amount < 0 else ""
    pounds, pence = divmod(abs(amount), 100)
    return f"{sign}{pounds}.{pence:02d}"
