# pennyroll

Splits an amount of money between people so that no penny is lost.

```python
from pennyroll import split

split(1000, [1, 1, 1])  # [334, 333, 333]
split(5000, {"ana": 3, "bo": 1})  # {"ana": 3750, "bo": 1250}
```

Amounts are whole pennies. The shares always add up to the amount.

- `split(amount, weights)`: shares in proportion to the weights.
- `even(amount, count)`: equal shares.
- `format_pennies(amount)`: `-1050` as `-10.50`.

Python 3.10 or newer, no dependencies. MIT.
