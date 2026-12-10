# 107-fallow-base worklog

On branch 107-fallow-base, from master 9f7d487.

## Progress

- Decision: `scripts/fallow-audit.sh` passes `--base "$(git merge-base HEAD origin/master)"` to `fallow audit --gate all`; fallow's own default is the branch's upstream. No origin/master, or no shared history (a shallow clone), exits 1 naming the `git fetch` that fixes it.
- Decision: the root `fallow` script runs `scripts/fallow_audit_test.sh` first (~1.5 s), so the guard's test is in the gate without touching `check` (outside the owned files).
- Test (throwaway repo, real fallow): pushed branch over the complexity bound fails, from the checkout and from a linked worktree on its own pushed branch; fallow's default base on that branch passes with 0 changed files (the premise); master in step passes; missing origin/master fails. Red check: dropping `--base` fails the two pushed-branch cases (5 failures). A detached worktree did not catch it (no upstream, so fallow falls back to origin/master), hence the worktree case pushes its own branch.
- Past case (`.agents/worklogs/107-past-case.sh`, ~9 min): clone at 9e77226 (bf7d14d^), upstream origin/88-move-godot = HEAD, origin/master = e2f48c4, suites run with `magick` hidden. Old command: 0 changed files, exit 0. New script: 663 changed files vs e2f48c4, CI's 10 complexity findings (image/crop.ts, image/numbers.ts), exit 1.
- Gate: fmt, lint, hooks pass. `bun run fallow` passes its test step, then stops at merge-coverage (no coverage in this worktree without `bun run test`).

Done: guard, test, past-case proof. Next: orchestrator lands. Tried and failed: detached worktree as the worktree case (see above).
