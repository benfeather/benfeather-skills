# #73: grader failures are recorded, bounded and resumable

## Decisions

- Failed vs malformed (`src/judge.ts`): a verdict file that parses is read whatever the exit code. Otherwise `failed` when the grader exited non-zero or wrote no file (a missing file is a failure even at exit 0, so a grader that dies quietly is retried on resume), and `malformed` only when it exited 0 and wrote a file that doesn't parse. The reason keeps exit code, duration and the last 500 chars of stderr, or of stdout when stderr is empty (Claude reports errors in its JSON transcript).
- `runAgent` errors with reason `command-failed` (settle probe, git init) become a failed judgement; `no-credential` still throws, since every judgement would fail the same way.
- Graders skip the pre-run skills listing (`AgentSession.listSkillsFirst: false`): the listing refuses a run before an agent is paid for; a grader's empty repo has no skills, so it only added a CLI start and its 60 s timeout per judgement. The settle probe still runs, but its failure now fails one judgement.
- Grader timeout: `GRADER_TIMEOUT_MS` = 5 min in `harnesses/all.ts` beside `graderFor` (grader policy; also keeps `cli.ts` at the 10-import cap). Passed as `JudgeContext.graderTimeoutMs`; `AgentSession.timeoutMs` is required, run-fixture passes `AGENT_TIMEOUT_MS` (30 min).
- Stop: `MAX_FAILURES_IN_A_ROW` = 3 per cohort (`src/judge-pairs.ts`); only `failed` counts, malformed resets the streak. Throws `grader-failed` after logging the third failure; no scorecard is written.
- Readable threshold: `MIN_READABLE_SHARE` = 0.9 per condition and its baseline (`src/scorecard.ts`), not in the keep rule, since that is pre-registered and changing it would change every run's digest. `KeepVerdict` is now a union: `keep: null, margin: null, withheld` when short. An unscored baseline now gives no verdict rather than a cut.
- Resume: `judgements.jsonl` beside the run folders (`src/judgement-log.ts`), appended per judgement; key = registration + grader label + a + b + sha256(input). Failed entries are kept for diagnosis but never reused; malformed ones are reused (the grader answered).
- Registration (`src/check-files.ts`): `git check-ignore` on the checks folder's files plus `.`; if `.` itself is ignored (fixture in an ignored folder) nothing is skipped, so the check scripts stay registered. Outside a work tree nothing is skipped. `loadFixture` takes an `exec`. The pilot's fixtures (pests-included evals-pilot worktree) have only tracked files in `checks/`, so their digests are unchanged.
- `readRuns` now throws `no-runs` itself (moved from grade-fixture to keep it at 10 imports).

## Evidence

- `tests/judge.test.ts`: fake graders for exit 1 with usage-limit stderr, hang past a 200 ms timeout, exit 2 with a cut-short file, malformed file, a hanging skills listing (skipped), a failing settle probe, no credential.
- `tests/grade-resume.test.ts`: stop after 3 failures naming the usage limit; one hung judgement fails alone; resume asks only for the missing/failed ones, then none; a registration change re-asks all. Red-checked the registration key by removing it (test fails).
- `tests/check-files.test.ts`: ignored `__pycache__` left out; ignored fixture folder counts all; outside a repo counts all; check-ignore failure refuses. Red-checked the ignored-folder guard.
- `tests/keep-verdicts.test.ts`, `tests/format-scorecard.test.ts`: withheld verdicts.

## Unproven

- A real grader killed by the timeout whose children keep its stdout pipe open would still block `spawnExec` (Bun's timeout kills only the direct child). The fake uses `exec sleep`. Not seen in the pilot.
- No paid run: the usage-limit text is modelled on Codex's message, not captured from a real run.

## Checkpoint

Done: all six criteria, tests, README; `bun run check` exits 0 at this commit. Next: orchestrator lands it; after Codex resets, the pilot reruns `bun run evals scorecard` on each fixture (resumes from `judgements.jsonl`). Tried and failed: nothing.
