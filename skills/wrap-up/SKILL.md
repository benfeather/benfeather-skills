---
name: wrap-up
description: "Stop an orchestrator's run cleanly, with every worker checkpointed and the record resumable. Takes an optional deadline (default 5m). Use when a session must end or a usage limit is near."
argument-hint: '[deadline, e.g. 10m]'
---

The user is about to hit a usage limit or shut the environment down. Bring the run to a clean stop by the deadline (the argument, or 5 minutes): every worker checkpointed, the record current, nothing lost. Work by the `orchestrator` skill's record, landing and worker terms.

1. **Stop launching.** Record the wrap-up and its deadline in the log.
2. **Message each running worker** "wrap up" with `t3_thread_send` to the delegate's thread in the record. The `orchestrator` skill's contract reference says what that means.
3. **Handle each report** as it arrives, waiting for completion notifications:
   - Land the task only if its gate passed on its head and it fast-forwards onto the base with no rebase.
   - Otherwise mark it `stopped`, and write in its row its branch and what comes next. Its worker committed what was left as `WIP:` on that branch, which outlives the worktree T3 may clean up; a successor resets onto it, by the orchestrator's brief reference (Where).
   - File the environment issues it names; launch no fixes.
4. **At the deadline**, cancel (`task_cancel`) each worker that hasn't reported. Mark it `stopped`, commit what its worktree holds uncommitted as `WIP: <task-slug>: uncommitted at wrap-up` on its branch, and record that branch and its last checkpoint.
5. **Tidy.** Remove the worktree and branch of every landed task that still has one, and the scratch output (renders, builds, logs) of landed tasks; keep every stopped task's branch and scratch output. Run `git worktree list` and name in the record any worktree no row owns, for the user to keep or remove.
6. **Close.** Commit the record and push the base (never `main` or `master`). Tell the user what landed, what stopped, the environment issues left open, and how to resume: `resume run <slug>`.

The wrap-up is done when no worker is running and every task's row says where it stands.
