# The fix brief

The fixer works from the filed issue alone, so nothing of our project can reach the PR. The diff is the smallest change that fixes the issue, easy to review in one sitting: no refactors, renames or formatting outside it.

1. **Fork and clone** into the scratchpad: `gh repo fork <owner/repo> --clone=false`, then clone the fork and add the upstream as `upstream`. Branch from upstream's default branch, named after the issue (`fix-<number>-<slug>`).
2. **Commit as Ben**, set on this clone only: `git config user.name "Ben Feather"` and `git config user.email "43571410+benfeather@users.noreply.github.com"`. Follow the repo's commit conventions, sign-off (`git commit -s` for a DCO) and AI-disclosure rules.
3. **Fix with a test** that fails before the fix, where the repo has tests. Run the repo's own checks (lint, format, tests) as CONTRIBUTING or CI names them, and read their output.
4. **Open the PR** from the fork: `gh pr create -R <owner/repo> --head benfeather:<branch>`, its body in the repo's PR template, or the `pr` skill's without one, linking the issue (`Fixes #<n>`).
5. **Clean up**: delete the clone; keep the fork.

Report the PR URL, its head commit and the checks you ran. A fix that grows past one session stops before step 4 and reports why: the issue stands alone.
