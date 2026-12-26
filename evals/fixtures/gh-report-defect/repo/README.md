# market-ledger

Works out what each stall at the Tolverne Saturday market is owed, or owes back.

- `python3 statement.py data/takings-2026-02.csv` prints each stall's statement.
- `python3 -m unittest discover tests` runs the tests.

A stall shared by several traders is split between them by the days each one stood there. `vendor/` holds the libraries we use, copied in so that the market office needs nothing but Python.
