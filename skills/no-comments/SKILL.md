---
name: no-comments
description: "Strip a change's comments through a comment auditor delegate, fix what it flags, and encode the constraints comments claim. Use at a spec's end before code-review, or to clean up comments. Load when your brief makes you the comment auditor."
---

# No comments

When your brief makes you the **comment auditor**, follow [references/comment-auditor.md](references/comment-auditor.md) and nothing below.

Otherwise you run the pass: the comment auditor judges every comment with fresh eyes, and you check its verdicts and fix the code it flags.

## Scope

The caller's files or diff. Otherwise the diff from the default branch, working tree included. At a spec's end, the integration branch against its base.

## Steps

1. **Audit.** Commit the work in scope, so the auditor's edits are the only uncommitted diff. Start the comment auditor with `delegate_task` (role `review`, shared checkout) at the fast tier and high effort, its brief's first line loading the `no-comments` skill as the comment auditor, then the scope. Its rules live in its reference, so the brief carries the scope alone. Follow its `next` until it reports.
2. **Check.** Read its report and `git diff`. Reject edits to anything but comments, edits outside the scope, a deletion an exception protects, a `MUST KILL` whose reason misstates the code, and a flag against code kept on purpose. A reshape flag on a surprise in our own code stays actionable, and its comment stays deleted.
   - A keep survives only with proof that it is about something we cannot change.
   - Find the scoped lint and type suppressions it missed. One guarding correctness or safety is a `MUST KILL`.
   - Restore a deletion only when an exception fits exactly and its proof sits in scope.
   - Before accepting a thin `IMPORTANT` or `do not remove` kill or keep, trace its symbol's history with `git log -L :<symbol>:<file>` and `git log -S '<text>'`, and read the commits they name. An ambiguous kill stays deleted; a refuted or still-ambiguous keep is deleted.
   - A rejected report: revert its edits with `git restore`, and rerun the auditor once with the failure named. A second rejection is reported open and fails the pass.
3. **Shape.** Fix trivial accepted flags directly: delete a dead path, drop a parameter, use the real API. When a fix needs a new shape, design it once for the whole accepted set and the code around it, in the `codebase-design` skill's vocabulary, and stop at the sketch.
4. **Fix.** Implement the smallest root-cause fix in scope, removing every workaround the auditor named. When the root cause lies outside the scope, land the smallest in-scope fix and report the rest open.
5. **Encode.** A constraint comment says `do not remove`, `do not change wording` or `talk to X before changing`. Keep one about something we cannot change. For the rest, offer the cheapest in-scope encoding: a type, a runtime check, a test or a lint. Wait for approval; an unattended run needs the caller's approval in its brief. Approved, encode it and delete the comment. Otherwise delete the comment, report the constraint open, and sketch the out-of-scope work.
6. **Report.** Commit the pass on its own. Report the deletion count, restored comments, reruns, the design sketch, fixes, encoding offers and encodings, unenforced constraints, and other open work.

The pass is done when every accepted flag is fixed, encoded or reported open, and the repo's gate is green.
