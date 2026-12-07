# Vet a performance number

Use this for every performance number you report or act on: a before and after, a regression, a hillclimb's harness, a choice between libraries or settings. Answer each question with evidence from a run, not a reading of the code.

For a quick ballpark Ben asked for, one run is enough: still answer questions 4 and 7, and say it was one run. A choice between options is never a ballpark.

## Before the first run

- Write the claim you expect to make, in the words you would ship: "export is 30% faster at p50 on the 60k-row dataset". The questions test that sentence.
- Read the measurement script, and note what it times, what it counts and what it ignores.
- Check the machine's load (`uptime`) and its cores (`nproc`, or `sysctl -n hw.ncpu` on macOS). Other agents share it: when you cannot quiet it, interleave the sides so both see the same noise, and say so.

## The questions

1. **Why not twice as fast?** Name the limiter. Profile in a run you don't report, since profilers slow the work: CPU per process, a runtime profiler, I/O wait, syscall counts. Map the hot spot to source. When the load generator saturates first, you measured the load generator. When a change did not move the number, the limiter says why.
2. **Was each side tuned?** Run every side as production runs it: release builds, production flags and environment, the same batching, pools, caches, versions and data. A side on defaults means you compared configurations, not code. A limiter that is a setting (a commit per row, a debug build, a missing index) means that side is untuned: tune it and measure again before naming a winner.
3. **Did it break a limit?** Do the arithmetic against disk and network bandwidth, against cores times cost per operation, and against the share of the run the changed piece took. Removing 10% of a run makes it at most about 11% faster. A result past a limit measured a cache, a no-op or a bug.
4. **Did anything fail?** Count failures and non-success responses, and check that outputs are correct, not only present. Rejections are fast and retries are slow. When the script counts no errors, add the count.
5. **Does it reproduce?** Run each side at least 5 times, alternating, so warm-up and drift favour neither: `python3 scripts/ab.py` in this skill does it and reports each side's median and range. A gap inside the run-to-run spread is no measurable difference.
6. **Does it matter?** Beside any micro result, measure the end-to-end path a user waits on, at realistic sizes and concurrency, and give the micro result as a share of it.
7. **Did the work happen?** Confirm it ran inside the timed region: the request arrived, the rows were written, the result was used. Lazy code (an iterator nobody reads, a promise nobody awaits, a result the compiler drops) and timeouts produce numbers for work that never ran.

## Report

- Lead with the verdict: faster, slower, no measurable difference, or inconclusive.
- Give the number with its unit, the run count, the range and the limiter: "p50 41 ms → 33 ms, median of 7 runs per side, range 32 to 35 ms after, bound by JSON parsing on one core."
- Call it inconclusive when you cannot name the limiter, when a side ran untuned, or when questions 4 and 7 went unanswered, and name the gap.
- Put one number in a PR body, and the runs, range and limiter evidence in a linked file.
