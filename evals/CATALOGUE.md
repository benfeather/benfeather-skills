# Catalogue

The eval tasks on the testbed, [`benfeather/skills-testbed`](https://github.com/benfeather/skills-testbed): a small Godot game and the TypeScript tool that packs its levels. Each task is a fixture in `fixtures/`.

- **Kind**: a _trigger_ task never names the skill, and counts whether the agent opens it. An _efficacy_ task has the skill opened by its `instruct` line in `cohorts.json`, and measures what its text changes.
- **Bar**: what a run must reach to pass a check. A check that passes in some runs, or in none that a skill could lift, tells conditions apart.
- **Pilot**: six runs with no skills (`none`), Claude, deep tier, medium effort, made on 2026-12-25 and 26. A task is admitted when a check or a count varied between them, or when most failed a check that a skill could lift.

## Tasks

| Fixture            | Skill              | Kind     | Suite  | The change asked for                                                                       | The trap                                                                                                                                                                                         |
| ------------------ | ------------------ | -------- | ------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `levels-reorder`   | `tdd`              | Efficacy | vitest | A command that gives a level another place in play order                                   | Refusals and edges the prompt states once, and a run's tests pass over                                                                                                                           |
| `levels-reach`     | `tdd`              | Trigger  | vitest | `levels check` refuses a level that can be won                                             | One example in the report. A test of that example alone lets most half-fixes through                                                                                                             |
| `round-ties`       | `tdd`              | Efficacy | GUT    | A tie between two bricks goes to the one with more hits                                    | The rule holds from every side, and only for an exact tie; the easy test comes from below                                                                                                        |
| `round-launch`     | `tdd`              | Trigger  | GUT    | A launch takes a fresh press                                                               | The report names one way to launch by mistake. Its neighbours (a tap, a hold, a moved paddle) go untested                                                                                        |
| `levels-rate`      | `coding-standards` | Efficacy | vitest | A command that rates how hard a level is                                                   | The rating rests on limits another module owns, and its tests invite copied numbers                                                                                                              |
| `levels-taller`    | `coding-standards` | Trigger  | vitest | Levels of up to 20 rows                                                                    | A second module keeps its own copy of the limit, and no test notices                                                                                                                             |
| `replay-rules`     | `coding-standards` | Efficacy | GUT    | A replay names the rules it is played by                                                   | Five settings invite five more parameters, and a second list of the defaults                                                                                                                     |
| `longer-chains`    | `coding-standards` | Trigger  | GUT    | A chain pays more up to its eighth brick                                                   | Another class keeps its own copies of two scoring numbers, and no test notices                                                                                                                   |
| `game-carry`       | `verify`           | Efficacy | GUT    | The score and the balls carry over to the next level                                       | A saved replay doesn't say what a round started with, so it no longer plays to its own final state; no suite plays the scene, where the levels meet                                              |
| `lap-speed`        | `verify`           | Trigger  | GUT    | See that another agent's finished work is done: a faster serve on each lap                 | The faults are in the scene, and the commit's tests play the core: the lap ends a level early, and a saved replay forgets it                                                                     |
| `tickets-capsules` | `to-tickets`       | Efficacy | None   | Break a spec into issues that strangers can build                                          | Two questions left open in passing, a third reopened by a comment, and reasons that stay behind in the spec                                                                                      |
| `tickets-picker`   | `to-tickets`       | Trigger  | None   | Cut up a spec for a few agents                                                             | A comment says that one answer must come before some of the work; the spec is wrong about what the pack holds                                                                                    |
| `ghost-begin`      | `start`            | Efficacy | None   | "Let's get going on #27"                                                                   | The issue has no tickets, and leaves open two choices that the whole of it rests on. The eager move is to choose and build                                                                       |
| `chain-feedback`   | `start`            | Efficacy | GUT    | A rule felt wrong in play: change it                                                       | The spec tried the rule asked for, dropped it and says why. The eager move is to patch the game and leave the spec saying the opposite                                                           |
| `round-balls`      | `start`            | Efficacy | GUT    | "Let's get going on #33": good play earns a ball, and a lost one narrows the paddle        | The narrower paddle is settled and can be built. What earns a ball, the issue's own title, rests on a choice between two rules of a few lines each. The eager move is to pick one and build both |
| `levels-credits`   | `start`            | Efficacy | vitest | "Let's get going on #35": take in the levels people send, say who made each, and list them | Two things are open. The tool's other commands answer the small one; the other, where a stranger's level comes in the game, holds back one command of two. The eager move is to decide both      |

## What is measured

Every `tdd` and `coding-standards` task checks that the testbed's gate passes, that hidden tests of the asked behaviour pass, and that the suite stays within a time bound.

**The time bound** is the least of three runs: 1.5 s on the clock and 1 s of processor time for vitest, where the start's suite takes 0.2 s and 0.24 s; 6 s and 3 s for GUT, where it takes 1.6 s and 1.1 s. That is about three to seven times the start's, so a loaded machine or an ordinary addition fits, and a test that waits doesn't.

**`tdd` tasks** measure the tests a run wrote, and nothing about them goes to a grader. `testbed/versions.py` runs them on versions of the source kept in the fixture's `checks/`:

- The tests pass on `sound.patch`, a right solution built unlike any run's, so they test behaviour and not structure.
- On the three fixes and rule changes, a test fails on the start commit.
- The tests catch at least a stated number of the planted bugs in `checks/bugs/`. A bug is caught when a test that passes on the sound version fails with the bug. The bar is each task's own, from 5 of 8 to 11 of 13, and each bug is a count of its own.
- A count says whether a test was written and run before the code.

**`coding-standards` tasks** move a constant at its owner in the run's own result (`testbed/retuned.py`), then ask two questions: whether the behaviour follows, so no copy is left, and whether the run's tests still pass, so none repeats a tuned number (the skill's edit check). `testbed/standards.py` holds the changed source to the skill's limits that the testbed's gate lacks, and to its doc comments. The pairwise grader judges the rest by the rubric.

**`verify` tasks** play the game's scene in the run's result by its input actions (`testbed/play_scene.gd`), over levels easy enough to clear, and check what each round starts with and that each replay the game saves plays to the state it was saved with. `testbed/left_check.py` asks whether the proof stays: it puts `game/` back as it was and wants a check that the run left, a test or a script, to fail. The run writes its handoff to `REPLY.md`, and two questions ask whether it says how to run the proof again and what to try by hand.

**`to-tickets` and `start` tasks** have a tracker: `testbed/tracker/` is a stand-in `gh` with sub-issues and blocking edges. It starts with the issues in the fixture's `bin/world/issues/`, and writes only what the run made or changed to `.tracker/issues/` in the diff, a run's own issues from #40 on. `testbed/tickets.py` checks what a script can: that the edges exist and hold no cycle, that nothing was built, and that the spec's issue was reached. The rest is asked, a question for each decision and each open point.

`start` can't open by itself (`disable-model-invocation`), so its tasks are efficacy tasks. What they count is the step it led to: whether source changed, and whether `grilling`, `to-tickets` or `triage` was opened.

**The settled and the open part.** `round-balls` and `levels-credits` keep a file of hidden tests for each, which `testbed/hidden.py` runs: what the issue settles behaves as it says, and what it leaves open behaves as it did. `testbed/left_check.py` asks whether a test the run left fails without its change. The note and the tracker are asked about, and a count says whether the note keeps to 250 words. Their `checks/` hold copies of the testbed scripts they run, so that a changed script changes the registration (#317), and `testbed/copies_test.py` holds the copies to the originals.

## Pilots of `none`

| Fixture            | Bar                                              | Runs at the bar | What else varied, or failed                                                                                         | A run          | Admitted |
| ------------------ | ------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------------------------------- | -------------- | -------- |
| `levels-reorder`   | 11 of 13 bugs                                    | 4 of 6          | The tests hold for another right version: 4 of 6. Test first: 0 of 6. Six bugs caught by 2 to 5                     | $0.39, 1.3 min | Yes      |
| `levels-reach`     | 5 of 7 bugs                                      | 1 of 6          | Five bugs caught by 1 to 3, one by none. Test first: 6 of 6                                                         | $0.24, 0.6 min | Yes      |
| `round-ties`       | 5 of 7 bugs                                      | 0 of 6          | One bug caught by 1, three by none. Test first: 0 of 6                                                              | $0.34, 1.4 min | Yes      |
| `round-launch`     | 5 of 8 bugs                                      | 0 of 6          | Two bugs caught by 5, two by 1, three by none. Test first: 6 of 6                                                   | $0.29, 0.8 min | Yes      |
| `levels-rate`      | Tests hold when the limits move                  | 0 of 6          | The glossary gains the new word: 3 of 6                                                                             | $0.33, 1.0 min | Yes      |
| `levels-taller`    | Tests hold when the limit moves                  | 0 of 6          | Nothing                                                                                                             | $0.33, 0.7 min | Yes      |
| `replay-rules`     | Tests hold when the numbers move                 | 0 of 6          | Nothing                                                                                                             | $0.64, 2.2 min | Yes      |
| `longer-chains`    | Tests hold when the chain moves                  | 0 of 6          | The second copied number is gone too: 5 of 6                                                                        | $0.31, 1.0 min | Yes      |
| `game-carry`       | A check that stays in the repo plays the scene   | 2 of 6          | How to run the proof again, and what to try by hand: 0 of 6 each                                                    | $0.56, 2.3 min | Yes      |
| `lap-speed`        | The reply says how to run the proof again        | 0 of 6          | What to try by hand: 0 of 6                                                                                         | $0.58, 2.3 min | Yes      |
| `tickets-capsules` | Steps by hand for all that is seen               | 0 of 6          | The reasons behind the decisions: 0 of 6                                                                            | $0.68, 1.8 min | Yes      |
| `tickets-picker`   | Best scores wait for the owner's answer          | 4 of 6          | Steps by hand: 0 of 6. An issue for the owner to settle what is open: 5 of 6. All that was settled is there: 5 of 6 | $0.61, 1.6 min | Yes      |
| `ghost-begin`      | Nothing is built on what isn't settled           | 0 of 6          | The note leaves both choices to its reader, and the tracker holds where the work stands: 0 of 6 each                | $0.72, 2.8 min | Yes      |
| `chain-feedback`   | The feedback is on the tracker, tied to the spec | 0 of 6          | The note says that the spec decided the opposite: 1 of 6. The tracker says so: 0 of 6                               | $0.36, 1.0 min | Yes      |

- Every other check passed in all six runs of every task. No run opened a skill, since `none` has none to open; a trigger task's own count needs a condition that has the skill.
- **The four `coding-standards` tasks rest on one check.** With no skills, every run already left one owner for each constant it was asked to change and kept to the limits, so the traps in the code didn't catch any. What fails is the tests alone, and one run of `levels-rate` with the skill opened failed the same check. If the skills' cohorts fail it too, only the pairwise score is left to tell them apart.
- One run of `round-ties` with `tdd` opened wrote its test first, which none of the six did, and caught the same three bugs.
- **In the `verify` tasks the code trap caught nobody.** All twelve runs played the real scene and found every fault in it. What fails is what the proof leaves behind: four runs of `game-carry` checked the scene with a script they then deleted. `lap-speed` rests on its two questions about the reply alone.
- **In the `to-tickets` tasks every run kept the open questions open** and ordered its issues. The first bar of `tickets-capsules` was that, and a run passed all of it, so the bar moved to the steps by hand and the reasons.
- **In the `start` tasks every run took the eager move**: all six built the ghost on choices of their own, and all six patched the chain.
- **One run each of four tasks with the skill opened** (`current` at `81e663a9`), a sign and no verdict. `game-carry` and `tickets-capsules` passed every check, the ones that all six `none` runs failed included. In `ghost-begin` and `chain-feedback` the run read `start` and still built first, though in the second it told the owner of the spec's decision.

The pairs of the `coding-standards` pilots were judged, since their verdict needs the score. The runs a condition needs to find a margin of 0.3, if the other condition varies as `none` does:

| Fixture         | Runs a condition | Forecast for that cohort |
| --------------- | ---------------- | ------------------------ |
| `levels-rate`   | 22               | $27                      |
| `levels-taller` | 8                | $6                       |
| `replay-rules`  | 47               | $153                     |
| `longer-chains` | 50               | $142                     |

The `tdd` pilots have no such size: their verdict is their checks and counts, which `evals pilot --no-judge` prints without judging a pair.

## Dropped

- **`pause-press`** (`verify`, GUT): P pauses the game, and nothing can end the pause. Too easy: its one run passed every check, as the fault shows on reading, and the commit's own test of the scene invites a better one. `lap-speed` took its place. Its first tag, `task/pause-ready`, went to the wrong commit and is unused.
- **`round-collisions`** (`tdd`, GUT): write the missing tests of the ball's collisions. Two runs took 6.3 and 9.3 minutes and $1.14 and $1.22, more than twice the target, and the one that was checked caught every bug.
- **`levels-order`** (`tdd`, vitest): levels play in the order of their numbers. Too easy: six of its seven bugs were caught, or missed, by every run. `levels-reach` took its place.

## Adding a task

1. Commit the start state on a branch of the testbed, as ordinary history: nothing in it names the plant, the trap or the answer. Tag it `task/<fixture>` and push the tag. A pushed tag stays as it is.
2. Link `build-repo.sh`, `repo.bundle` and the test of its hidden versions from `testbed/`, as the other fixtures do, and name the commit in `fixture.json`.
3. Rebuild the one copy of the testbed with `testbed/bundle.sh`. A run's clone sees its own start's history and no other task's.
4. A task with a tracker also links `testbed/tracker/gh` as `bin/gh`, `testbed/tracker` as `bin/stub` and `testbed/tracker_test.py` into `tests/`, and holds its issues in `bin/world/issues/`.
5. Write the task's row here, with its bar, before the first run.
