---
name: wrap-up
description: "Stops an orchestrator's run with every worker checkpointed and the record resumable. Use when a session must end or a usage limit is near."
---

Start no new work and land nothing.

1. **Send each running worker** this, with `t3_thread_send` to its thread:

   > Wrap up. Finish the step you are on and start no other. Commit it, with `WIP: ` first in the message if it is half-done. Checkpoint with what comes next spelled out for a fresh agent. Skip the gate and report `stopped`, with your branch.

2. **As each reports**, mark its task `stopped` in the record, with its branch and what comes next.
3. **After five minutes**, `task_cancel` each worker that hasn't reported, commit what its worktree holds as `WIP:` on its branch, and record it the same way.
4. **Tell the user** what stopped, where each task stands and how to resume: `resume run <slug>`. Commit the record first when it is a file.
