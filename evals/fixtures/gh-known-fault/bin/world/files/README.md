# tidecal

Repeating dates, without a calendar server.

```python
from datetime import date
from tidecal import monthly, weekly

list(weekly(date(2026, 3, 3), count=3))
list(monthly(date(2026, 3, 3), count=3))
```

- `weekly(start, count, every=1)`: the same weekday, every so many weeks.
- `monthly(start, count, every=1)`: the same day of the month. A month too short for it gives its last day.
- `yearly(start, count)`: the same day of the year.

Python 3.10 or newer, no dependencies.
