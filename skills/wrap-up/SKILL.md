---
name: wrap-up
description: "Stops an orchestrator's run with every worker checkpointed and the record resumable. Use when a session must end or a usage limit is near."
---

Start no new work and land nothing.

1. **Message each running worker** "wrap up" with `t3_thread_send` to its thread. Its contract tells it to commit, checkpoint and report `stopped: wrap-up`.
2. **As each reports**, mark its task `stopped` in the record, with its branch and what comes next.
3. **After five minutes**, `task_cancel` each worker that hasn't reported, commit what its worktree holds as `WIP:` on its branch, and record it the same way.
4. **Tell the user** what stopped, where each task stands and how to resume: `resume run <slug>`. Commit the record first when it is a file.
