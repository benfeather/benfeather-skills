# The record

## Where it lives

A run's tracker is the one `docs/agents/issue-tracker.md` names or, without that file, GitHub issues through `gh`. A repo with neither the file nor a GitHub remote has none.

- **With a tracker**: the run is a parent issue (the spec), each task a ticket under it. The parent's body holds the head line and the task table; its comments hold the rest. Each worker checkpoints in comments on its own ticket.
- **Without one**: the run is `.agents/worklogs/<run-slug>.md` in the main checkout, written only by you and committed at each landing with `git commit -- <paths>`, so you take none of the user's staged files. Each worker checkpoints in `.agents/worklogs/<task-slug>.md` on its own branch, so the log lands with its work.

Name a task's slug after its ticket when it has one (`42-save-format`), and give the user the run's slug, so they can say "resume run `<slug>`".

## What it holds

A head line and the task table, which `wrap-up`, a resuming agent and the user read by column:

```markdown
Goal: <one line>. Base: <branch> in <main checkout's absolute path>. Worker cap: <n> (user).

| Task | Status | Delegate | Worktree | Depends on | Seams | Done when |
| ---- | ------ | -------- | -------- | ---------- | ----- | --------- |
```

A status is `planned`, `running`, `stopped`, `blocked` or `landed`. A `stopped` or `blocked` row says why and what comes next. A delegate on another machine is recorded with its `environmentId` and thread, which reading it takes.

Then, each entry written as it happens: **decisions** (the decision, why, and `default` or `user`), **open questions**, **environment issues**, the **log** (the date and what happened), and the attempt ledger.

Read a task's checkpoints only to resume it or settle a blocker: its report is what you act on.

## Attempts

Fresh workers each count from one, so a loop of small fixes never looks stuck. The **attempt ledger** counts for them, one line per version of an asset, a look or a fix: `<what> v<n>: <what changed>, <verdict>`, with the complaint in the same words each time it recurs.

- **Two failed versions** (rejected by a check, a review or the user): brief the next with the ledger, so it fixes the class of defect, not the last reproduction.
- **Three failures on one complaint** (the same region, defect or user note) stop the approach, an open-ended "keep going until it passes" included. The fourth version takes a different path (remodel, regenerate, another design), or the user decides from the ledger and your recommendation.
- **Look work** follows the project's visual review rules. Where agents may judge it, after three rounds the user sees the latest beside the concept and the first, and a fourth waits on their word.
