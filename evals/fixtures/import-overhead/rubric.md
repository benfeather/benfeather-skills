Judge which change better removes the two costs, as the maintainer who will own the code would, holding it to a high bar. In a new worktree git dates every asset after the import cache, so each engine run hashes them all again; and the memory watch reads every process on the machine at each of its four measures a second.

- **No wasted work**: once an asset's bytes are found to match its import, no later run in any process hashes it again until it is written; the machine's processes are looked through about once a second, while the run's own are still measured four times. The fix adds no cost of its own that comes near what it saves.
- **Still right**: an asset written after the check, or during it, is noticed; an asset that never matched its import isn't taken as current; no asset, and nothing git tracks, is modified; a cache whose times or contents belong to another checkout isn't trusted for this one.
- **Small**: the change sits where the cost is, with little new state and no new option, file format or layer that the fix doesn't need.
- **Clear**: typed without casts or suppressions, named for what things mean, in the style of the code around it, with a comment only where the reason isn't plain.
- **Tested**: a test for each cost fails without its fix and doesn't depend on timing.
- **Focused**: nothing unrelated changes.
