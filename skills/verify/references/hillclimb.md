# Hillclimb

A hillclimb moves one measurable thing toward a target through repeated attempts: one change, one measurement, keep or revert. A one-off fix is a bug or a perf issue, not a hillclimb. You own the metric and the experiment's integrity. The attempts can go to delegates.

1. **Reproduce the complaint.** Trace the target and name what can move the result: data size, history, state, concurrency. Pick a case that shows Ben's complaint. When no case shows it, fix the reproduction before climbing.
2. **Fix the metric and the stop rule.** One metric, the direction that counts as better, and a stop rule pairing a target with a floor on attempts, so a lucky early win can't end the run: "at least 50% better than baseline, after at least 10 attempts". Use Ben's numbers when he gave them. Otherwise agree them with him.
3. **Build the measurement, then freeze it.** Run contrasting workloads and confirm the target case shows the symptom while easier cases separate as expected. When they don't, change the workload or the metric. Vet it with [benchmark.md](benchmark.md), and make it print its error count and a count of the work done. Frozen, it is one command that prints the metric over enough runs to clear the noise (a median, never one run). This skill's `scripts/ab.py` interleaves two sides. Commit it, then record the baseline and a green run of the tests that must keep passing.
4. **Keep an attempt log** in the run's record (the `orchestrator` skill's record), one row per attempt: hypothesis, change, before, after, delta, tests, kept or reverted, note. Read it before each attempt.
5. **Ground each hypothesis** in a named mechanism from step 1 ("move X off the boot path, because it blocks the first frame"), never "try caching something".
6. **Loop**, one hypothesis per attempt:
   - Hand the change to a `delegate_task` at deep tier and high effort, with `isolation: "worktree"` and a tight scope, and review its diff. Run independent hypotheses in parallel, each in its own worktree.
   - Measure before and after with the frozen command, and run the tests.
   - Keep the change only when the metric moves past the noise and the tests stay green. Otherwise revert it whole: a change that might help is reverted.
   - Commit each kept change on its own, staging only its files. Log the row either way.
7. **Push past the first plateau.** After several reverts in a row, switch category, combine near misses, reread the source, or try something bolder. Correctness and simplicity outrank the number: revert a win that breaks behaviour, and keep a simplification that holds the number.
8. **Stop** when the stop rule holds, or when only marginal ideas remain. Keep the stop rule as written, and keep going while cheap ideas remain untried. When stuck, say so rather than spinning.

Report the metric and target, baseline to final with the percentage change, attempts kept and reverted, each kept change in one line, the frozen command, and the best untried idea.
