# Performance

This repo's hot paths: the code a user or an agent waits on. The `coding-standards` skill's Performance rules read this table. Code off these paths stays the readable version.

| Hot path                                       | Budget                                               | Benchmark                                      |
| ---------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------- |
| [what is waited on, and the code that does it] | [a number, its unit, and the worst case it holds at] | [the committed command that prints the number] |

A change to a hot path reports its benchmark's number before and after. The gate fails a result past its budget: [the gate step that runs the benchmarks, or "not wired yet"].

A path joins the table when a number shows someone waits on it.
