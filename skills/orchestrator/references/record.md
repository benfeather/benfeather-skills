# The record

## Where it lives

A run has a tracker when `docs/agents/issue-tracker.md` exists; it holds the commands, and `docs/agents/triage-labels.md` the label names.

- **With a tracker**: the run is a parent issue (the Spec), each task a ticket under it. The parent's body holds the task table; its comments hold the log, decisions and questions. Each worker checkpoints in comments on its own ticket.
- **Without one**: the run is `.agents/worklogs/<run-slug>.md` in the main checkout, written only by you and committed at each landing with `git commit -- <paths>`, so you take none of the user's staged files. Each worker checkpoints in `.agents/worklogs/<task-slug>.md` on its own branch, so the log lands with its work.

Name a task's slug after its ticket when it has one (`42-save-format`), and give the run's slug to the user so they can say "resume run `<slug>`".

## The run's record

```markdown
# Run: <title>

Goal: <one line>. Base: <branch> in <main checkout's absolute path>. Worker cap: <n> (user).

## Tasks

| Task | Status | Delegate | Worktree | Depends on | Seams | Done when |
| ---- | ------ | -------- | -------- | ---------- | ----- | --------- |

## Attempts

- <asset, look or fix> v<n>: <what changed> → <verdict and the complaint, in the same words each time it recurs>

## Decisions

- <decision>: <why> (<default | user>)

## Open questions

## Environment issues

## Log

- <date time> <what happened>
```

A task's status is one of `planned`, `running`, `stopped`, `blocked`, `landed`. A `stopped` or `blocked` row names why and what comes next.

With a tracker, the same sections live in the parent issue: the task table in its body (one row per ticket), the rest as comments.

## Workers' checkpoints

The `worker` skill owns its checkpoint format. Read a task's checkpoints only to resume it or settle a blocker; its report is what you act on.
