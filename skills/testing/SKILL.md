---
name: testing
description: Tests that catch bugs. Load before writing or changing a test, or building or fixing anything test-first.
---

Write the tests once the code they test works.

- **What a caller relies on.** Assert results, state, exit codes and files. Leave free what the request leaves free, such as a message's wording.
- **A test per rule** the request states, each refusal and edge among them. Then each rule's neighbours: the nearest input that must behave differently, two inputs at once, and what the change must leave as it was.
- **See it red.** For each rule, break the code the way a hurried fix would, too loose or too strict, and run the tests. Where none fails, add the one that does, then put the code back.
