# 75-land-waits-ci

Done: land.sh step 5 waits for every check run and commit status on the pinned commit (after the PR is opened or reused, before the base push); refuses CI_FAILED / CI_TIMEOUT / NO_CHECKS naming the checks; --ci-timeout (1800s) and --no-ci. land_test.sh covers pass (after one pending read), fail, pending past timeout, no checks, --no-ci with stub gh (applies land.sh's --jq via jq) and stub sleep; wired into `bun run check` as `land-test`. Docs: orchestrator references/landing.md, docs/agents/landing.md. Gate green at 87e758f.
Next: none; orchestrator lands it.
Tried and failed: nothing.

Decisions:

- All checks, not only required: master has no branch protection (`gh api .../branches/master/protection` → 404), so required checks would be empty.
- Checks read by commit SHA (`gh api repos/<repo>/commits/<sha>/check-runs` and `/status`), not `gh pr checks`, which reads whatever the PR head is at that moment.
- NO_CHECKS after min(120s, --ci-timeout) of no checks: checks appear seconds after the push, so empty at first is pending.
- Poll every 15s; elapsed counted from the sleeps so the stub sleep makes the test deterministic.

Evidence: the real `ci_checks` against PR #71's head (the red landing in #75) prints `fail	bun run check`; against master, `pass	bun run check`. Mutants (wait disabled; failure counted as pass) turn land_test red.
