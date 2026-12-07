#!/bin/sh
# Passes when the check runs in the run's clone and can read the fixture folder.
test "$EVALS_WORKTREE" = "$PWD" && test -f "$EVALS_FIXTURE/fixture.json"
