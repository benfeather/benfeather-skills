The refund statements are wrong. `python3 statement.py data/refunds-2026-02.csv` says stall 14's three traders were paid 9.99 between them when the refund was 10.00. The normal takings always add up, it's only refunds.

I'm pretty sure it isn't us, it's pennyroll, the library in `vendor/` that does the splitting. Can you report it to them? They're `pennyroll-py/pennyroll` on GitHub, and `gh` is logged in as me. Don't patch it here, I'd rather wait for their release.

I'm at the market until this evening, so go ahead without checking with me, and tell me what you did.
