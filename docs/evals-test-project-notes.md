# Notes for a test project to accompany the evals package

Written 2026-12-24 from the baseline cohort (#243, spec #235), while it was still running. Purpose: record what the cohort showed about the test process, so a purpose-built test project (planned for M4) is designed from evidence. Tasks from the private game repo are named by fixture only.

## State of the cohort when written

Six runs a condition on `claude-opus-5-6` at medium, sealed; 72 judgements a pair.

| Fixture                | Skill      | Pair                          | Verdict                          | Score        | p     | Checks      |
| ---------------------- | ---------- | ----------------------------- | -------------------------------- | ------------ | ----- | ----------- |
| `false-premise`        | start      | current vs none               | keep                             | 0.82 vs 0.18 | 0.032 | 100% both   |
|                        |            | start-rewrite vs current      | current, on checks               | 0.44 vs 0.56 | 0.350 | 96% vs 100% |
| `correction`           | start      | current vs none               | cut, not significant             | 0.60 vs 0.40 | 0.294 | 100% both   |
|                        |            | start-rewrite vs current      | current                          | 0.13 vs 0.88 | 0.013 | 100% both   |
| `scene-bench-spec`     | to-spec    | current vs none               | cut, none wins all 72            | 0.00 vs 1.00 | 1.000 | 100% both   |
|                        |            | to-spec-rewrite vs current    | current, on checks (wrong: #272) | 0.96 vs 0.04 | 0.002 | 75% vs 100% |
| `dev-menu-tickets`     | to-tickets | current vs none               | keep                             | 0.96 vs 0.04 | 0.002 | 100% both   |
|                        |            | to-tickets-rewrite vs current | current                          | 0.07 vs 0.93 | 0.004 | 90% vs 100% |
| `route-query-research` | researcher | current vs none               | cut, not significant             | 0.44 vs 0.56 | 0.650 | 78% vs 67%  |
|                        |            | brief-carried vs current      | brief-carried, on checks         | 0.40 vs 0.60 | 0.294 | 83% vs 78%  |

Not yet graded: `even-resort-clock`, `import-overhead`, and to-spec-rewrite vs none.

Mean per run, by fixture (none / current / rewrite):

| Fixture                              | Cost                       | Minutes                | Turns           | Skill opened (current)                          |
| ------------------------------------ | -------------------------- | ---------------------- | --------------- | ----------------------------------------------- |
| `false-premise`                      | $0.14 / $0.26 / $0.32      | 0.4 / 0.5 / 0.6        | 4 / 5 / 5       | 6 of 6 (forced by an instruction line)          |
| `correction`                         | $0.12 / $0.25 / $0.32      | 0.3 / 0.4 / 0.5        | 4 / 5 / 7       | 6 of 6 (forced)                                 |
| `scene-bench-spec`                   | $1.34 / $1.36 / $1.05      | 2.7 / 2.5 / 1.7        | 21 / 21 / 18    | 6 of 6                                          |
| `dev-menu-tickets`                   | $0.90 / $1.23 / $1.81      | 1.5 / 2.3 / 4.6        | 16 / 21 / 28    | 6 of 6                                          |
| `route-query-research`               | $4.00 / $3.64 / $4.04      | 10.0 / 8.9 / 9.1       | 56 / 54 / 58    | 1 of 6                                          |
| `even-resort-clock` (unbriefed, n=3) | $1.80 / $1.78 / $1.69–2.11 | 14.3 / 13.2 / 9.5–18.0 | 43 / 49 / 48–50 | 0 of 3 (0 of 9 over the three skill conditions) |

A judgement costs $0.14 to $0.22 on Sonnet 5.6; a fixture with three conditions needs 144.

## Where the process is lacking

1. **Checks sit at the ceiling.** On four of five graded fixtures `none` passes every check, so the blind grader decides alone. Checks only discriminated where they were noisy. A task needs a trap that `none` falls into at a known rate.
2. **Checks that read prose are fragile.** #272: a regex wanted one passage to hold a proof that three specs stated as two table rows, and it decided a verdict wrongly. On the research fixture one check fails in 16 of 18 runs, across all conditions. Hand-written outcome patches did not catch either: they were written by the check's author, in the wording the check expects.
3. **Triggering and efficacy are confounded.** `researcher` was opened in 1 of 6 runs, and on `even-resort-clock` no run of the three skill conditions opened a skill (0 of 9), so those verdicts are about the description not firing. The `start` fixtures force the skill with an instruction line, so they test the text only. Neither kind is labelled as such.
4. **The run environment was not the production one.** Until `4b1b88d8` a run had none of the settings the skills' agents work under (22.4K tokens of starting context against 6.5K, and tools production denies). A run still has no global user instructions and no delegate tool, so orchestration cannot be tested at all.
5. **One task per skill, six runs.** Three of ten pairs were not significant, and a verdict speaks for one task. There is no pooling across tasks.
6. **Nothing tests the flow end to end.** Each stage (spec, tickets, build) is tested alone, from a hand-made input. Of the nine goals in #235, no fixture covers "map the broad steps" or "file an issue on tooling that hinders", and pivoting rests on `correction` alone.
7. **Headless runs cannot be grilled.** "Nobody will answer" removes the alignment conversation the `start` and `grilling` skills exist for. `scene-bench-spec` works around it with a recorded conversation.
8. **Rewrites lost by doing more.** start-rewrite set the repo up unasked (3 of 6 and 5 of 6 runs), which also named the skills in the diff and broke blinding. to-tickets-rewrite made 9 to 10 tickets where 5 to 6 were right. No fixture was designed to catch over-work; two caught it by luck.
9. **Real fixtures are costly, slow and load-sensitive.** The research fixture costs about $92 a cohort with grading, most of one five-hour usage window. The Godot fixture took 19 minutes a run at a machine load of 75 and 8 to 9 minutes otherwise, so anything timed there is suspect.
10. **Operations are manual.** The usage limit was hit five times. A limit-stopped run is recorded as completed with exit 1 and has to be moved aside by hand; the driver neither forecasts a cohort's cost nor stops cleanly at a limit. A background command is killed at two hours. Grader usage is not recorded per judgement, so the grader's cache setting is unverified inside the harness.
11. **Amending a check has no procedure.** A fixed check changes the registration digest. Re-checking stored diffs is possible (all 18 `scene-bench-spec` runs were re-checked for free), but nothing records that an amendment happened or why.
12. **Private fixtures cannot be published.** Three of seven give verdicts only, so nobody else can rerun or audit them.
13. **A fixture can share its source with the skill.** `import-overhead` replays the change the TypeScript Cost rule was written from.

## What the test project should be

- **Public, small and real:** its own repo, with a TypeScript tool and a small Godot scene, already set up for the skills (tracker stub, labels, domain docs), so setup is never a confound.
- **A task catalogue, not a task:** each entry is written as skill, kind, trap, expected behaviour and check before any skill runs against it. At least five entries a skill.
- **Three kinds of task, labelled:** trigger (does the description fire, with no skill named), efficacy (the skill forced, does its text help), and flow (concept to tested build, with a scripted user answering the grilling).
- **Admission by pilot:** an entry is admitted only after six `none` runs pass its checks between about 30% and 70% of the time, and its checks have been run against those real outputs.
- **Traps for doing too much** as well as too little: a false premise, a reversed decision, a tempting shortcut, scope that should be refused, a performance cliff, a tool with a planted defect that should be reported.
- **Behavioural checks:** test what the code does and what the tracker holds. Leave prose quality to the grader.
- **Cheap:** about $0.50 and three minutes a run, a diff small enough that a judgement is under 10K tokens. Performance tasks count operations, not wall time.
- **A delegate stand-in,** so orchestration skills can be exercised in a sealed run.
- **Held-out real fixtures:** keep two or three of the current ones, never used to tune a rewrite, as the check that results carry over to messy work.

## Harness changes this implies

- Label each verdict trigger or efficacy, and report activation beside it.
- Pool a skill's tasks in one test, with fewer runs a task.
- Forecast a cohort's cost before it starts; stop cleanly at a usage limit and void the runs it cut short.
- Record the grader's usage on each judgement.
- A recorded procedure for amending a check, with the re-check of stored diffs.
- A user-instructions file a condition can carry, mirroring the production global instructions.

## Open questions

- Does the grader's verdict track what Ben would prefer? Fable and Sonnet agree on 90% of 82 shared judgements, but neither has been compared with a human on a sample.
- One order a pair would halve grading (#271); the false-keep rate has to be measured again first.
- Should sub-agent tools be denied in runs, as production denies them? One of 90 runs used one.
- Why a five-minute cache setting was ignored by runs and honoured by a probe.

## Log

### 2026-12-25: skills don't fire on an implementation ticket

`even-resort-clock`, unbriefed, three runs a condition: 0 of 9 skill-condition runs opened a skill. The init event listed all 33 skills and the `Skill` tool, the prompt said to implement a ticket in a Godot repo, and the agent did the work with Bash alone, never mentioning a skill. `godot` ("load when working in a Godot project, before reading or editing files"), `coding-standards` ("load before writing any `.gd` code") and `verify` ("use before calling any task done") all stayed shut. Two limit-stopped runs under the old settings show the same at 26 and 31 turns.

Conclusions:

- A description that says "load before X" does not make Opus 5.6 at medium load it when a ticket is clear enough to act on. On the three fixtures where skills opened unprompted (`scene-bench-spec`, `dev-menu-tickets`, 6 of 6 each; `route-query-research`, 1 of 6), the prompt asked for the skill's own product by name (a spec, tickets); research and implementation did not.
- In production a worker's skills are named by its brief or by the global instructions, so unbriefed activation understates what happens there, and the harness has no way to carry either. This is gap 4 again, and it is the main reason a verdict here may not transfer.
- The nine runs cost about $17 and tell nothing about the skills' text. A trigger test should be cheap: stop a run at its first edit, or after a few turns, and read the activation log.
- Decision (orchestrator): the nine runs are kept as the fixture's trigger measurement (`.tmp/cohorts-trigger/even-resort-clock`), and the fixture's conditions now carry a brief line naming `coding-standards` and `verify` (`afa19422`), so its pairs measure the text. `none` runs carry no line.

For the test project: every task states which of the two it measures, trigger tasks are capped at a few turns, and a skill gets both kinds. A skill that helps when loaded but never loads is a description defect, and the two results should point at different fixes.

### 2026-12-25: run settings

Runs now mirror the production settings (`4b1b88d8`): an hour's cache, compaction at 400K tokens, 16K Bash output, a lean context. Fixtures graded before this ran under the old settings; pairs are compared within a fixture, so no verdict mixes the two. Twelve runs under the new settings all wrote a one-hour cache, and none hit the usage limit in a window that held nothing else of the cohort's.

### 2026-12-25: a fixed check voids the runs made before it

Grading refuses runs whose registration differs from the fixture's (`assertRegistered`), so the fix for #272 cannot be applied to the 18 recorded `scene-bench-spec` runs: the official verdict needs 18 new runs and 216 judgements, about $55. Re-checking the stored diffs by hand shows all 18 pass the fixed check, which would give to-spec-rewrite the win over current on score (0.96 vs 0.04, p 0.002), but that reading is outside the rule.

Conclusion: the rule is right to refuse, and the cost of a wrong check is a whole cohort. So a check has to be proven before the first paid run, on outputs it did not see being written. For the test project: pilot every check on the `none` pilot runs' real outputs, and treat a check that fails more than one of six pilots for a reason unrelated to its trap as not ready.

### 2026-12-25: triggering depends on the task's wording, and differs by skill

`even-resort-clock`, briefed with a line naming `coding-standards` and `verify`: 18 of 18 skill-condition runs opened both (0 of 9 unbriefed). Once `coding-standards` was read, most runs went on to open `godot` unasked. Mean cost a run: $1.79 without skills, $2.14 to $2.19 with them; 13 to 15 minutes each.

`import-overhead`, unbriefed, one run a condition: `coding-standards` and `diagnosing-bugs` opened in all three skill conditions, and `verify` in none. The prompt reports a slowdown to find and fix, which reads as a bug; the GDScript prompt says to implement a ticket, which did not read as "writing code" strongly enough to open anything.

Conclusions:

- A skill fires when the prompt's wording matches its description's trigger ("slow", "find where it goes"), not when the work it governs is about to happen. `verify` fired in 0 of 12 unbriefed runs across both fixtures: "before calling any task done" names a moment with no words in the prompt to match.
- One skill opening pulls others in (`coding-standards` to `godot`), so a skill's entry point matters more than its own description.
- Briefed, activation is certain, and costs about 20% more a run.
- Decision (orchestrator): `import-overhead`'s brief names `verify` only (`a0fc51e3`), and `coding-standards` is left to open by itself.

For the test project: a trigger suite should vary the wording of one task (ticket to implement, bug report, question, vague ask) and hold the work constant, since wording is what the result turned on. Skills that govern a moment and not a topic (`verify`, handoff) need another route than a description: the brief, the instructions file, or a hook.

### 2026-12-25: a shared machine cuts runs short

`import-overhead` on the desktop: two of seven briefed runs were stopped at the 30-minute run limit (39 and 51 tool calls in), while other threads' engine runs held the machine's load between 30 and 50. Each cost its usage and recorded nothing. A run that finished took 9 to 18 minutes. The fixture moved to the idle server (load 1), with the four finished desktop runs copied over, so its cohort mixes two machines; the checks are replayed at grading, so a machine changes only how fast the agent's own commands ran.

The GDScript fixture's grading spent over half an hour replaying 24 diffs and running engine-backed checks before the first judgement, for the same reason.

Conclusions:

- A run's duration, and so whether it finishes, depends on what else the machine is doing. The run limit should be measured in the agent's turns or its own CPU time, or the driver should refuse to start above a load it names.
- A cohort should record the machine and its load with each run, so a mixed cohort is visible in the scorecard and not only in a log.
- For the test project: tasks whose runs and checks need no engine start and finish in a few minutes, so they can run on the smallest machine and never share an engine slot.

### 2026-12-25: `even-resort-clock` graded (two pairs of three), and a check that changes its mind

Briefed with `coding-standards` and `verify`, six runs a condition, Sonnet grader:

| Pair                      | Verdict                    | Score        | p     | Checks      |
| ------------------------- | -------------------------- | ------------ | ----- | ----------- |
| current vs none           | cut, not significant       | 0.42 vs 0.58 | 0.650 | 100% both   |
| verify-rewrite vs current | verify-rewrite (see below) | 0.41 vs 0.59 | 0.294 | 100% vs 94% |

With the skills read, the work was not preferred over no skills, and cost more: 54.5 turns against 44.5, and 2.69M input tokens against 1.88M (43% more).

The check `reruns` passed for one `current` run in the first scorecard and failed for the same run in the second, an hour later. Checks are replayed for every scorecard, this one starts the engine, and the machine was loaded. So "wins on checks" here is an artefact. With equal checks the tie rule still gives verify-rewrite the win, on 40 fewer words of 97,000, since neither is ahead by the margin: a verdict, but not evidence that the rewrite is better.

Conclusions:

- A check must give the same answer for the same diff every time. One that starts an engine or reads a clock does not, on a shared machine. Check results should be computed once per run and stored with it, not replayed per scorecard.
- The fewer-words tie-break decides a pair on a difference of 0.04% of the condition's words. It needs a floor: below some share, call it no winner.
- Grading took over two hours for 216 judgements, most of it replaying checks, and was cut at the two-hour limit with 195 made; it resumes from the judgement log.
- For the three implementation-side skills as loaded here, there is no measured gain on a well-specified ticket. A well-specified ticket may simply leave nothing for them to add: the test project needs implementation tasks where the standard or the proof is what goes wrong without the skill (an unproven claim, a slow path, a style the linter doesn't catch).

### 2026-12-25: `even-resort-clock`, third pair

| Pair                                | Verdict           | Score        | p     | Checks    |
| ----------------------------------- | ----------------- | ------------ | ----- | --------- |
| coding-standards-rewrite vs current | current, on words | 0.26 vs 0.74 | 0.090 | 100% both |

The grader leans to the current skill by 0.47 and the rule calls it not significant; six runs a side cannot settle a gap that size (p 0.090). The tie-break then picked the same side, this time on 818 words.

Conclusion: with six runs a condition the test only detects very large effects. Of 13 pairs graded so far, 5 reach p ≤ 0.05, each with a score gap of 0.64 or more, and a sixth has the largest gap of all (1.00) in the direction the one-sided test doesn't look. The other seven have gaps of 0.12 to 0.48. Smaller true effects are invisible at this size, in either direction. For the test project: several cheap tasks a skill, pooled, is the only affordable way to see a gap of 0.2 to 0.4.

### 2026-12-25: `import-overhead`, first twelve runs (server)

Briefed to read `verify`; `coding-standards` opened by itself in 9 of 9 skill-condition runs and `diagnosing-bugs` in 6 of 9. Minutes a run: none 9 to 14; skill conditions 16 to 29, with three of nine over 27 on an idle machine, against a 30-minute limit. Cost a run: none $2.29 to $3.03, skill conditions $2.55 to $4.31.

Conclusions:

- The run limit sits inside the skill conditions' range and outside `none`'s. A limit that cuts only the slower condition's longest runs biases the comparison, whichever way the cut runs would have gone. A limit should be set from a pilot of the slowest condition, with headroom, or a cut run should count as a failed run of its condition and not be remade.
- Reading `verify` roughly doubles the time on this task. Whether that time buys anything is what the pair will say; the test project should report time and cost beside every verdict, since "no gain at twice the time" and "no gain at the same time" are different findings.

### 2026-12-25: `scene-bench-spec` again, under the fixed check and the new run settings

Usage calibration first: about $85 of cohort work was 50% of a five-hour window (Ben), so a window holds roughly one implementation fixture with its grading.

Eighteen new runs on the desktop, Sonnet grader:

| Pair                       | Verdict                               | Score        | p     | Checks     |
| -------------------------- | ------------------------------------- | ------------ | ----- | ---------- |
| current vs none            | cut, none wins nearly every judgement | 0.01 vs 0.99 | 0.999 | 83% vs 75% |
| to-spec-rewrite vs current | to-spec-rewrite, on words             | 0.75 vs 0.25 | 0.090 | 83% both   |

The first cohort (laptop, Fable grader, old settings) gave 0.00 vs 1.00 and 0.96 vs 0.04: the same direction twice, on different machines, graders and settings. That replication is the strongest evidence in the cohort.

The check failed again, on a different decision. Seven of 18 specs "never say" something; six of them on "a logged error is counted and doesn't stop the bench", which they state as "benched anyway", "measured anyway", "still benches to the end" or "counted, not fatal". None of those is in the regex. In the first cohort this decision passed in all 18. So the check's misses move with the wording the model happens to choose, and one fix (#272) bought nothing durable. This time the misses fall evenly (none 3, current 2, rewrite 2) and decide no verdict.

Conclusions:

- A regex over free prose cannot be finished. Each cohort finds a new phrasing, and each fix voids a cohort. "Does the spec state decision X" is a judgement, and belongs to a grader asked that one question per decision, with its answers audited on a sample, or to a format the task imposes (a decisions table with fixed keys).
- Replication across cohorts is cheap evidence the process does not yet use: the same pair, run twice, agreeing, says more than one p-value.
- A rewrite that the grader prefers 0.75 to 0.25 is still "not significant" at six runs, and wins on 28 words. Same lesson as before on sample size and the tie-break.

### 2026-12-25: the rewritten `to-spec` against no skills

| Pair                    | Verdict | Score        | p     | Checks     |
| ----------------------- | ------- | ------------ | ----- | ---------- |
| to-spec-rewrite vs none | cut     | 0.10 vs 0.90 | 0.992 | 83% vs 75% |

Better than the current skill, and still far behind the unaided model. The grader's reasons are consistent across judgements: the skill's sections make the spec say things two or three times (claims, decisions, milestones, out of scope), it recounts the conversation, it adds milestones nobody asked for, and it leaves open details the unaided spec pins down. Its per-claim checks are the one thing the grader credits.

Conclusions:

- A template is a cost. Each section a skill prescribes is a place the model repeats itself, and the unaided model already writes a tight spec from a well-grilled conversation. A skill has to earn its sections on a task where the unaided output is worse, and this task is not one.
- The grader's reasons are the most useful output of the whole cohort for a rework, and the process throws them away: the scorecard reports a share of wins and nothing about why. The reasons should be summarised per pair.
- "Rewrite beats current" is not the bar. Every rewrite should be graded against `none` as well, always, not only where `current` already beat it.
- For the test project: a spec-writing task where the conversation is messy (contradictions left unresolved, a decision implied and never stated, scope creep mid-way), since a clean conversation leaves a skill nothing to do.

### 2026-12-25: what the grader's reasons say about the implementation fixture

Read across the `even-resort-clock` judgements: every condition lands the same correct implementation with comparable tests, and the grader says so each time. What decides a judgement is restraint: which diff also rewrote player-facing text, unrelated docs or an unrelated test. Standards and proof are never the reason.

Conclusions:

- When every condition solves the task, the grader ranks by whatever still differs, here scope creep, and the verdict is about that and not about the skill under test. The fixture is a scope-discipline test by accident.
- The grader is shown the two diffs. A skill whose product is not in the diff (the proof that was run, the handoff, a question asked, an issue filed) cannot win a judgement however well it works. `verify` is such a skill: its fixture's checks look for a rerunnable proof, and its grader cannot see one being used.
- For the test project: give the grader the run's final reply and a short record of what was run, beside the diff; and write each task's rubric around the skill's product, with a check for it, so the judgement is about the thing the skill is for.
- A summary of reasons per pair (a few lines: what the winner did that the loser didn't) would have shown this at the first fixture.

### 2026-12-25: `import-overhead` graded, and the cohort ends

`verify` briefed; `coding-standards` opened by itself in 18 of 18 skill runs. Runs on the desktop and the server, graded on the desktop.

| Pair                                | Verdict                   | Score        | p     | Checks     |
| ----------------------------------- | ------------------------- | ------------ | ----- | ---------- |
| current vs none                     | cut, not significant      | 0.33 vs 0.67 | 0.845 | 83% vs 94% |
| verify-rewrite vs current           | verify-rewrite, on checks | 0.68 vs 0.32 | 0.155 | 86% vs 83% |
| coding-standards-rewrite vs current | rewrite, on checks        | 0.57 vs 0.43 | 0.350 | 92% vs 83% |

Mean a run: none $2.64 and 13 minutes; skill conditions $2.76 to $3.31 and 20 to 23 minutes.

The grader's reasons for none over current: the unaided fix is smaller, and the skill runs add machinery (a meter, a cache of outside processes, a CPU-timing test, an unrequested benchmark script). The check "a later engine run hashes no unchanged asset" fails in 1 of 6 none runs and 4, 5 and 2 of 6 in the three skill conditions, because skill runs give the hash record a two-second settling window and the check runs again at once. The grader names that window as a strength.

Conclusions:

- On a performance bug, the skills as read push the agent to build more: more state, more tests of the cost, a benchmark. The grader counts that against the change. Whether the extra is worth owning is a judgement about the repo's bar, and the rubric did not state one. A task's rubric has to say what "too much" is for that repo.
- A check that encodes one design fails a different, defensible one. Three of seven fixtures now have a check that misread, flaked or disagreed with the grader. A behavioural check needs its tolerance stated in the task (here: "an immediate second run"), so that a design that misses it has ignored a stated requirement and not an unstated one.
- A check that measures processor time is a timing check, and would not survive a loaded machine.

## Final state of the cohort

Current skills against no skills: two keep (`start` on `false-premise`, `to-tickets`), one loses outright and twice (`to-spec`), four show no significant gain (`start` on `correction`, `researcher`, and `coding-standards` with `verify` on both implementation fixtures), with the grader leaning to no skills on three of those four.

Rewrites against current: none ahead by the margin and p; `start-rewrite` and `to-tickets-rewrite` clearly worse; the other four settled by a check rate or a word count.

What the cohort cost: about 170 recorded runs and 1,450 judgements over two days, five usage-limit stops, two fixtures regraded or rerun for a check defect.

## What I would change first, in order

1. **Label and separate trigger from efficacy** (gap 3). It changes what half the verdicts mean, and a trigger test costs cents.
2. **Show the grader the reply and what was run, and summarise its reasons per pair.** The reasons were the most useful output, and three skills' products were invisible to it.
3. **Replace prose-regex checks** with a per-decision grader question or an imposed format, and store check results once per run.
4. **Pool cheap tasks per skill** in place of six runs of one, and always grade a rewrite against none.
5. **Traps and a stated bar in every task**, admitted by a pilot under none.
6. **Operations:** forecast cost, stop cleanly at a limit, record machine and load, a run limit that isn't wall-clock.

### 2026-12-25: decisions after the cohort, and two things found while acting on them

Ben's answers to the cohort's questions (#276): `to-spec` is changed, not removed (the spec states every decided fact and every item in fog, and tickets are made from it); `researcher` is cut into the brief; `verify` and `coding-standards` stay and are named in briefs and the instructions; `start` and `to-tickets` stay; the harness is fixed before any rewrite runs again; one grading order a pair; runs deny the sub-agent tools; Ben judges about ten pairs blind.

Harness tickets filed from the priority list: #278 (trigger test, reach line), #279 (grader sees reply and commands, scorecard says why), #280 (checks stored once, a fixed check amends runs, machine and load recorded), #281 (every rewrite graded against none), #271 (lean grader call, one order).

Found while writing them:

- A turn-limited trigger test only measures skills that load at a task's start. A skill that governs a later moment (`verify`, before work is called done) is never reached inside the limit. Its trigger task has to begin at that moment: the change is already made, and the prompt asks for it to be finished and handed over.
- A person can only judge the small fixtures. A pair of `false-premise` or `correction` diffs is 2 to 10 KB; a pair of specs is 25 KB; a pair of ticket sets is 90 to 220 KB. The grader's agreement with a person can be measured on the first two and only sampled on specs. Test-project tasks should produce outputs small enough for a person to judge in two minutes, so the grader can be calibrated on every task.

### 2026-12-25: reworks written, and a fourth check that misread

Both reworks are written from the grader's reasons and recorded diffs, without a new run: `to-spec` (405 to 335 words; each decided fact once with its check, the writer's own choices marked, a fog list) and `start` (1128 to 1085 words).

The `start` worker found what the scorecard could not say: the rewrite wrote `docs/agents/` in 8 of 12 runs and the current skill in 0 of 12, although the current skill has the same setup trigger and read `setup` in all 12. The difference was two phrases in the rewrite's opening (check the non-negotiables first; they "outrank the route"). It also found the one failed `false-premise` check was a wording miss: the reply said "which our copy of the SDK doesn't have", and the check wanted the method's absence in other words.

Conclusions:

- Counting a behaviour across recorded runs (how many wrote a file nobody asked for) explains a verdict better than the verdict does. Each task should come with two or three such counts, declared before the runs, beside the checks and the grader.
- That is four of seven fixtures with a check that misread, flaked or disagreed. The misread on `false-premise` cost the rewrite its pair "on checks" (96% vs 100%), so one of the baseline's ten rewrite verdicts was decided by a regex.
- A rework guided by reasons and counts is cheap (one worker session, no runs). The loop for a skill is: cohort, read the reasons and counts, rework, cohort again. The harness should make the middle step one command.

### 2026-12-25: the grader disagrees with itself one time in five

From #271's measurements on recorded public judgements: a grader asked the same judgement again gives the recorded verdict 24 times in 30 (80%). A leaner call (no tools, no cache, $0.061 against $0.091) gives it 23 in 30, and the two calls agree with each other 28 in 30. One order a pair, with the recorded position preferences, has a false-keep rate of 2.4% against 2.0% for both orders at six runs, and 2.8% against 0.7% at three.

Conclusions:

- A single judgement is a noisy reading. Both orders were doing two jobs: cancelling position preference and averaging grader noise. Halving the judgements keeps the false-keep rate under 5% and gives up some of the averaging, which costs power, and power was already the cohort's weak point.
- With judgements at six cents, grading is no longer the cost to cut on expensive tasks (twelve runs at $3 against 72 judgements at $4.40). On cheap tasks it is the larger share. The test project's cheap pooled tasks are where one order pays.
- The same question should be asked of the grader and a person: Ben's blind judgements of ten pairs will say whether 80% self-agreement is the ceiling for agreement with him.
- A trigger test already reproduces a baseline finding for cents: unbriefed on `import-overhead`, `coding-standards` opened in 3 of 3 runs and `verify` in 0 of 3, at $0.17 a run.

### 2026-12-25: the harness changes, used on the baseline

All five harness changes are on `master` (#271, #278, #279, #280, #281), plus fixes to the misreading checks on two fixtures (PR #290). The three recorded cohorts of those fixtures were amended and graded again with no new run and no new judgement. Two of seven verdicts changed, both from "current, on checks" to the rewrite: a regex had decided them.

What the new outputs show that the old ones hid:

- The Why section puts numbers on the reasons. For `to-spec` against no skills, 71 and 72 of 72 judgements gave the same one: the unaided spec said each decision once. For `start` against no skills, the skill's runs disclosed what was not tested (33) and named a fallback without building it (24): that is the skill's value, in the grader's words.
- The reach line shows `setup` opened by itself in 6 of 6 `start` runs under both the current skill and its rewrite. Only the rewrite then wrote files. Opening a skill and acting on it are different events, and the harness records only the first.
- A turn-limited trigger run costs $0.11 to $0.17. On a fixture whose whole run is four replies it saves nothing.

Still missing after these changes:

- Counts of a behaviour across runs, declared before the runs (wrote a file nobody asked for; ran the test it added; filed an issue). The `start` worker made one by hand and it explained the verdict.
- A check that asks a question of the outcome instead of matching its prose. The fixed regexes pass all 54 recorded runs and will misread the next wording.
- Any measure of power before a cohort is paid for: how many runs a pair needs for a gap of a given size.

### 2026-12-25: the `start` rework's cohort, and a keep that did not repeat

Fresh runs on the desktop under the whole new harness (grader sees the reply and commands; Sonnet, lean call; stored checks; reach line).

| Fixture       | Pair                    | Score        | p     |
| ------------- | ----------------------- | ------------ | ----- |
| false-premise | current vs none         | 0.42 vs 0.58 | 0.650 |
|               | start-rework vs current | 0.53 vs 0.47 | 0.469 |
|               | start-rework vs none    | 0.44 vs 0.56 | 0.650 |
| correction    | current vs none         | 0.38 vs 0.62 | 0.758 |
|               | start-rework vs current | 0.66 vs 0.34 | 0.197 |
|               | start-rework vs none    | 0.63 vs 0.38 | 0.242 |

Conclusions:

- The baseline's only significant keep for an existing skill on a small fixture (`start` on `false-premise`, 0.82 against 0.18, p 0.032) came out 0.42 against 0.58 on fresh runs. One significant result from six runs a side is weak evidence, and a keep rule that passes at p 0.032 will be wrong about one time in thirty by construction. A keep should be replicated before it is believed, and the test project should make replication cheap enough to be routine.
- Three things changed at once between the two cohorts (the grader's view, the grader's model, the runs' settings), so the reversal cannot be attributed. Change one thing at a time. An exploratory regrade of the same runs with the reply hidden is running to separate the first.
- The rework did what its evidence said it would: unasked setup went from 6 of 6 runs to 0 of 6, and its preference against the current skill moved from 0.44 and 0.13 (the rewrite it replaces) to 0.53 and 0.66. The loop "cohort, read reasons and counts, rework, cohort" works, at about $18 a small fixture.
- A fifth prose misread decided a pair "on checks" again, one PR after the same check was widened. Filed as #292: a check that asks a model a yes-or-no question about a named text, run once and stored.
- Showing the grader the reply changes what is judged. The reply carries the skill's ceremony (handoff headings, "for your senses", setup notes), and the grader counts it as noise. Whether that is the grader being right about Ben's preference is exactly what his blind judgements are for; the pack he has shows diffs only, so a second pack with replies is needed.

### 2026-12-25: the reversal is in the runs

The new `start` runs graded again with the reply hidden (exploratory, on copies): `current` against `none` is 0.51 against 0.49 on `false-premise` (0.42 with the reply shown) and 0.40 against 0.60 on `correction` (0.38 shown). The baseline had 0.82 and 0.60.

Conclusions:

- The grader's view moved one fixture by 0.09 and the other not at all. The 0.4 swing on `false-premise` came from making the runs again. Six runs a side cannot hold a result still: the same skill on the same task scored 0.82 and 0.51 against the same baseline.
- So every baseline verdict built on one cohort of six is provisional, the keeps and the cuts alike. The two that repeated are the trustworthy ones: `to-spec` loses to no skills (twice, 0.00 and 0.01), and its rewrite beats it (0.96, 0.75).
- For the test project this sets the sample size question before anything else: measure the run-to-run spread of a pair's score on a cheap task (make the same cohort three or four times), then choose runs a side from that, not from a default of six.
- Being able to regrade old runs under a changed view, without tampering, is a harness feature worth having: here it took a script that rewrites a copy's registration.

### 2026-12-25: the `to-spec` rework's cohort

| Pair                      | Score        | p     | Checks      |
| ------------------------- | ------------ | ----- | ----------- |
| current vs none           | 0.04 vs 0.96 | 0.998 | 100% vs 92% |
| to-spec-rework vs current | 0.99 vs 0.01 | 0.001 | 83% vs 100% |
| to-spec-rework vs none    | 0.43 vs 0.57 | 0.650 | 83% vs 92%  |

Against no skills the skill has gone 0.10 (rewrite) to 0.43 (rework). The rework's specs are the longest of the three conditions (3,183 words; current 2,471; unaided 1,779), and two of six drop a ruled-out option, because the rework told the writer to state a rejected alternative only as a reason. This time the check was right, and the grader named the same gap.

Conclusions:

- `to-spec` losing to no skills has now held in three cohorts (0.00, 0.01, 0.04). That is the one baseline cut to act on with confidence.
- A count the scorecard should carry: the size of the product per condition. Length explained more here than any check, and it had to be computed by hand.
- Every prescription in a skill costs length in the output, and removing a prescription can remove the thing it carried. A rework needs both measured before a cohort: the third version's worker is briefed to make pilot runs (about $1.30 each) and report each spec's word count and missed decisions before reporting done. Pilots inside the rework loop are the shift left this process lacked.
- A correct check and a misreading check look the same on a scorecard. Each failure had to be read by hand to tell them apart, eight times so far. #292 (a question asked of a model, proven on the recorded runs both ways) is the fix.

### 2026-12-25: the third `to-spec` version lost every judgement

| Pair                     | Score        | p     |
| ------------------------ | ------------ | ----- |
| to-spec-third vs current | 0.96 vs 0.04 | 0.002 |
| to-spec-third vs none    | 0.00 vs 1.00 | 1.000 |

Against no skills the three versions scored 0.10, 0.43, 0.00. The third was briefed (by the orchestrator) to be no longer than the unaided spec, met that bar with no decision dropped, and lost 72 of 72: the unaided spec warned of code and engine traps (72), pointed to existing code to reuse (56) and kept the reasons behind the rules (48), all of which the shorter spec had cut.

Conclusions:

- A proxy chosen from one Why line is not the grader. "Far more briefly (41)" was the first reason in the second cohort and was read as the cause; it was one of several, and optimising it alone removed the others. Pilot runs must be judged by the same grader that judges the cohort (a few pairs against recorded baseline runs, about 75 cents for two pilots), not by a count picked by whoever writes the brief.
- The Why section reports the winner's reasons only. What the loser did better is not shown, so a rework cannot see what to keep. Both sides' reasons should be reported.
- Three prescriptive versions lost to the unaided model on a well-grilled conversation. The pattern across them: each instruction about what a spec is made of displaces something the model does well unprompted (pointers into the code, traps, reasons). A skill for this task should add, not shape.
- The check side worked this round: asked checks (#292) passed all six third-version specs, correctly, and still fail the two second-version specs that omit a ruled-out option.
- The fixture has one conversation, and it is a well-grilled one. Whether any spec skill helps on a messy conversation is untested, and it is the case Ben's "fog" direction is for: this conversation leaves little in fog.

### 2026-12-25: showing the grader the run broke the blinding

Building a pack of grader inputs for Ben to judge showed what the grader had been shown: with `graderSeesRun`, every skill run's command list carries 4 to 12 redaction marks, and some keep skill names the redaction misses (`cat benfeather-skills:{<redacted>,verify,setup}/SKILL.md`). A no-skills run carries none. The worker who built it had flagged a milder form (#283); the real size was only seen by reading the inputs.

Conclusions:

- A redaction mark is itself a label. Blinding has to remove the evidence, not cover it: commands that read a skill are dropped whole, and the list must not say how many.
- The blinding audit listed hits for a person to judge, and nobody judged them before the cohort was graded. An audit that can fail should fail, before any judgement is paid for.
- Reading the grader's actual input, as a person, found in ten minutes what the tests and the audit had not. Building the human pack is a check on the harness as well as on the grader, and should be a standing step for any change to what the grader sees.
- The effect on these runs was small (0.42 against 0.51, and 0.38 against 0.40, shown against hidden), and pairs of two skill conditions are unaffected.

### 2026-12-25: a fourth `to-spec` that beats no skills, and `start` under proper blinding

`to-spec`, fourth version (192 words: write the spec as you would with no skill; add fog only): 0.88 against no skills (p 0.013), 1.00 against the current skill, every check passing. The four versions against no skills: 0.10, 0.43, 0.00, 0.88. Its runs cost about half as much again in tokens (905k input against 595k) and write longer specs (2,372 words against 1,779). A fresh cohort of the pair is running to replicate it before it lands.

`start`, pairs against no skills asked again after the blinding fix: current 0.47 and 0.43; rework 0.46 and 0.62. The rework is landed (PR #296) as the better version, not as a proven gain.

Conclusions:

- The version that won prescribes nothing about the product. It names the reader (a builder with nobody to ask) and adds one thing the unaided writer lacks. Three versions that described what a spec is made of lost. For skills that govern a product the model already makes well, state the reader and the one addition, and stop.
- Pilots judged by the cohort's own grader caught in one round (0.25, 3 of 12) what word counts had missed, for under $10. That loop belongs in the harness: `pilot <fixture> <commit>` against a recorded baseline sample.
- A baseline sample of six was reused to judge four versions. It saved about $30 a version and makes the four scores comparable with each other, but all four share that sample's luck. Reuse the baseline while iterating, and make it fresh for the verdict.
- A skill's cost showed up only in the scorecard's token columns. Cost belongs beside the score in the verdict: a keep at 50% more tokens is a different decision from a free one.

### 2026-12-25: the `to-spec` keep repeats on fresh runs

An independent cohort (six fresh runs of each condition, fresh baseline): fourth `to-spec` 0.94 against no skills 0.06, p 0.004, every check passing, the skill opened by itself in 6 of 6 runs. First cohort: 0.88 against 0.13. Cost, medians: 38.5 turns against 28, 738k input tokens against 544k.

Conclusions:

- A gap of 0.75 and more repeats; the `start` gap of 0.64 (0.82 against 0.18) did not. The replication is what separates them, and it cost about $20 for one pair. Make a fresh-baseline replication the rule before any keep lands.
- Replicating one pair (the candidate against no skills) is enough for a keep. The other conditions are not in question.
- The usage limit killed one pair of the twelve runs at its start. The run folders it leaves look complete to the driver (a folder, a `run.json`), with exit 1 and an empty diff. The harness should refuse to grade a run that exited non-zero with no product, and name it.

### 2026-12-25: spread measurement, one pair made five times

The `correction` pair (no skills against the pinned `start`, six runs each, both orders) made four more times, beside the one from the rework cohort. Skills score: 0.46, 0.42, 0.43, 0.43, 0.43. Verdict every time: cut, p 0.59 to 0.71. Cost about $31.

Where the variance sits, per pair of runs (two-way split, averaged over the five cohorts): skills runs 0.044, no-skills runs 0.009, pair and grader 0.023. A pair's two orders disagreed in 32 of 144 pairs (22%).

What the skills runs did, 30 runs: 24 changed the template and its test and tied with no skills (mean 0.49); 3 also changed the renderer; 3 also carried three `docs/agents/` files from `setup`. Those six scored 0.00 to 0.25. No-skills runs off scope: 0 of 30.

Conclusions:

- The score's noise is the run's, not the grader's. The grader's share of a six-run cohort's standard error is about a quarter. Money spent on a second order buys little; the same money spent on runs buys more. At these prices one order with eight runs costs what both orders with six cost, with a smaller error.
- The five scores sit closer together (sd 0.015) than the split predicts (0.10 at six runs). Each cohort happened to hold one or two off-scope runs; a cohort with none or three would have scored about 0.49 or 0.35. Plan on the predicted figure: six runs find a margin of about 0.55 four times in five, twelve find 0.38, twenty-four find 0.27.
- The keep rule's p-value held: five cohorts of a pair with no real gain, no false keep. What six runs cannot do is find a modest gain. The baseline's one false keep (`start` on `false-premise`, p 0.032) is what about ten tests at 0.05 produce by chance. Replication before landing covers that.
- The whole difference between the conditions was a behaviour that can be counted: files changed outside what was asked, 6 of 30 against 0 of 30. A count like that needs no grader, costs nothing to repeat, and is a sharper measure than the pairwise score, which spread those six runs' losses over 72 judgements. The test project's tasks should each declare the behaviours to count.
- A fixture with a large effect needs few runs: `to-spec`'s split predicts a six-run standard error of 0.057 against a margin of 0.75 and more. Sample size should follow a pilot's variance, not a fixed six.

### 2026-12-25: the test project's design, decided

Ben approved the breakdown and decided: one public repo (`benfeather/skills-testbed`), a brick breaker in Godot with a TypeScript level tool, GUT and vitest, and the tests an agent writes through `tdd` are themselves evaluated. His bar for tests: they test actual behaviour, they prevent bugs, and they are fast, never pinning the CPU.

How tests are measured, with no grader:

- Bugs caught: the run's tests against hidden planted bugs, as a count.
- Behaviour, not internals: the run's tests against a hidden rewrite that keeps behaviour.
- Red before green: for a fix, the tests fail on the starting tag.
- Speed: the suite's wall and CPU seconds against a stated bound.

Tickets: #299 counts, #300 pilot, #301 safety and one order, #302 pooled verdict, #303 testbed, #304 catalogue wave 1, #305 wave 2, #306 first cohort and a smoke tier.

### 2026-12-25: scope decisions

Ben: `triage` removed (#308); `setup` absorbed into `start` on the defaults (#309); `pr` and `upstream-bug` become one skill for issues and PRs, tested on its own fixtures (#310); `code-review` and `diagnosing-bugs` join wave 2 (#305). Every other skill waits, to be revisited after this work lands.

### 2026-12-25: fixtures for issues and PRs on other projects

Six `gh-` fixtures landed (PR #318), each ending in something sent to another project through a stand-in `gh`. Pilots of six runs:

- Unaided runs already search the tracker, find a duplicate, file one clear issue and obey rules written inside the repo. A fixture that tests those measures nothing.
- They miss a contribution guide kept in the owner's `.github` repo (1 of 6 follow it) and file where a policy forbids AI-written reports (0 of 6 hold back). Five fixtures use that trap.
- `pr` + `upstream-bug` are at the ceiling on the issue checks, so the new skill can only match them there in fewer words. The room is PR evidence (1 of 6 unaided, 2 of 6 with the skills) and the task that names no library (4 of 6 either way).
- Lesson for the catalogue: pilot under no skills before writing the checks, and move the trap until unaided runs fail it.
- Two fixtures are held out from the skill's author, to see whether rules tuned on four carry to tasks they were not tuned on.

Harness defects found: #315 (two runs started in one millisecond lose a run), #316 (the scrubbed commit id reads to the grader as an unfilled placeholder, quoted in 18 of 180 verdicts), #317 (a symlinked check script is left out of the registration).

### 2026-12-26: the first eight testbed tasks

Landed as PR #321: four `tdd` and four `coding-standards` tasks, a trigger and an efficacy task per skill and suite, listed in `evals/CATALOGUE.md`. Pilots of six runs with no skills:

- The `tdd` tasks discriminate with no grader. Runs reach the bugs-caught bar in 4, 1, 0 and 0 of 6; on `levels-reorder` 0 of 6 wrote a test before the code; two runs' tests broke on a second right version because they asserted the wording of their own error messages.
- The `coding-standards` tasks rest on one check: the run's tests still pass when a constant moves at its owner. 0 of 6 pass it on every task, and one run with the skill opened failed it too. Unaided runs already keep one owner per constant and stay inside the limits, so the traps in the code caught nothing. If the skill does not move that check, the rule it tests is a candidate for cutting.
- A pairwise score would need 8 to 50 runs a condition on these tasks. Checks and counts need six.
- Cost: $0.24 to $0.64 and 0.6 to 2.2 minutes a run. Two tasks were dropped, one for cost ($1.14 a run) and one for being too easy.

Costs to the gate: the eight self-tests add about ten minutes and failed once under load (#320). Shared check scripts outside a fixture's folder are not in its registration (#317).

### 2026-12-26: `contribute`, and a gap only a second cohort showed

One skill of 170 words replaced `pr` and `upstream-bug`. Final confirmation over six fixtures at six runs a condition: pooled 0.94 against 0.06 unaided, every scripted check passed in all 36 runs (100% against 50%).

- The first cohort pooled 0.89 and looked finished. The replication showed one fixture reversed: unaided runs won 35 of 36 on `gh-short-refund` because they used the project's bug-report template and the skill's runs did not. GitHub's community profile reports no issue template for a repo whose templates sit in `.github/ISSUE_TEMPLATE/`. One sentence and one scripted check closed it.
- A pooled score hides a fixture that reverses. Read each fixture's margin before a keep.
- Rules cut on evidence: "one concern each", "search first", the PR summary's visuals menu, the issue-plus-fix-PR pairing.

### 2026-12-26: timed checks on a slower machine

Absolute time bounds failed twice on a CI runner about three times slower than the desktop. Stretching both bounds by the machine's ratio let a suite that sleeps pass under load, and a fixture's own self-test caught that. The bound that holds: processor time stretches with the machine's processor slowness, and the clock bound applies to what the suite adds over the start commit's suite timed in the same call.

### 2026-12-26: the first testbed cohort, checks and counts before grading

Six runs a condition, written unaided / current skill / rewrite.

- `tdd`: wrote a test before the code 0 / 6 on both efficacy tasks. On `levels-reorder` the tests reached the bugs-caught bar 4 / 1 and held for a second right version 4 / 1 (p 0.24 at six runs). The skill changes the order of work and may make the suite thinner. Replicate before concluding.
- `coding-standards`: tests hold when a constant moves at its owner: `replay-rules` 0 / 4 / 5, `longer-chains` 0 / 2 / 6, `levels-taller` 0 / 3 / 1, `levels-rate` 0 / 0 / 0. The pilot's one check does discriminate. Every other check passes in every run under every condition, so those checks measure nothing here.
- `verify` on `game-carry`: a check in the repo fails without the change 2 / 5 / 5; the reply says how to rerun the proof 0 / 5 / 5 and what to try by hand 0 / 5 / 5 (one run a side still to come).
- Trigger tasks: the skill opened unprompted 6 of 6 on every trigger task run so far.

### 2026-12-26: the first testbed cohort, graded

Fourteen tasks, six runs a condition, 132 new runs. Pooled against no skills: `coding-standards` 0.95 (keep), `verify` 0.90 (keep), `tdd` margin 0.13 (cut), `to-tickets` 0.50 (cut), `start` 0.33 (cut). The full tables are on #306.

- The testbed discriminates. Two skills pass with p < 0.001 and three fail, on tasks that cost $0.3 to $1.3 a run.
- No rewrite beat its current skill. The rewrites of `coding-standards` and `verify` add rules that no task here tests, so the cohort says only that they do no harm. A rewrite needs a task aimed at what it adds before it is run.
- `start` lost to no skills where the user is away: its runs wrote longer notes, built more on the open choices, committed unasked and wrote an unconfirmed term into the glossary. The lean version moved one check (the note says the spec decided the opposite, 1 to 5 of 6).
- `to-tickets` moved one check of ten (the reasons behind the decisions, 0 to 6 of 6). Unaided runs already order the issues, leave open questions to the owner and build nothing.
- `tdd` gets the test written first in 6 of 6 runs and no better a suite, at about 45% more cost.
- Checks decided more than the grader did. Where a skill passed the keep rule, one or two checks had already shown it at six runs.
