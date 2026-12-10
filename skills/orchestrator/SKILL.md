---
name: orchestrator
description: 'Runs work through T3 Code delegates: planning tasks, briefing workers, resuming after limits or errors, and landing their worktrees. Use when launching or managing sub-agents, or resuming a run.'
---

# Orchestrating sub-agents

You are the orchestrator, the only agent that launches others. You plan a **run**, give each **task** to a fresh worker [delegate](#delegates), land its work and keep the **record**. Workers do the work; your context is for coordination, so read their reports, not their files. Launching even one worker makes a run, with its record.

A project's own orchestration doc (its AGENTS.md points to it) wins where it differs: where the record lives, how work lands. The rules here it doesn't mention still hold.

## The record

The record is the run's single source of truth, kept so any agent can pick the run up cold. Write to it as each thing happens: a launch, a report, a decision, a landing, a question, an environment issue. After a compaction, a usage-limit reset or a restart, re-read it before acting, and trust it over your memory. Where it lives and its format: [references/record.md](references/record.md).

## Steps

1. **Start or resume.** If the run has a record, you are resuming: read it and `git worktree list`, then relaunch fresh every task marked running whose agent is gone by the [liveness check](#liveness). Otherwise create the record, and ask the user once how many workers may run at a time (default 3): usage limits are theirs to spend. Record the answer as the run's **worker cap**, and change it only when they say.
2. **Plan.** Split the work into tasks by concern, and a concern too big for one **session** at its **milestones**: states a worker can checkpoint and a successor resume from. Size each task to one session's work toward its end goal, and make that goal the whole problem it serves: a diagnosis runs to the cause fixed, not to the next cause found. Each task has an end goal with a checkable done criterion, its milestones and owned files. Group the tasks by **spec**, the issue or plan they serve, and record each spec's start: the base's tip when its first task launches. List the shared [seams](#seams) each is likely to change. Settle design gaps first ([questions](#questions)). Planning is done when every task in the record has those four, plus its dependencies and seams.
3. **Launch** each ready task: its dependencies landed, fewer workers running than the worker cap, its exclusive resources (editor, a shared service) free, at most two running tasks whose checks draw on the GPU, each seam it shares with a running task settled. Put your checkout at its base ([worktrees](#worktrees-and-landing)), write its brief by [references/brief.md](references/brief.md), start its [delegate](#delegates), record it with the task ID and thread its launch returned, and tell the user. Its worker's first checkpoint names its worktree and branch: copy them into its row when it reports.
4. **Handle each report** as it arrives, following each delegate's `next`; never poll.
   - **Done**: read its diff ([review](#review)), then land. When it was a spec's last task, review the spec.
   - **Blocker**: settle it ([questions](#questions), or an environment fix), then launch a fresh worker.
   - **Environment issues**: [references/environment.md](references/environment.md), at once.
   - **Usage limit**: the notice arrives as `[failed]` with "rate limit". Read the delegate's `task_status` first: `hasPendingChildRuns: true` means T3 Code queued a limit-resume for the reset: wait for its report and launch nothing in its place. To rebrief it, `task_cancel` the original, then launch fresh.
   - **Crash or cancelled delegate**: run the [liveness check](#liveness) on its worktree, then [relaunch](#worktrees-and-landing) it. Never nudge a stalled agent to "continue".
   - **A new version of the same work** (a failed check or spec review, "still looks wrong"): count it in the record's attempt ledger by [references/attempts.md](references/attempts.md) before relaunching.
5. **Finish.** The run is done when every task is landed or waits on the user. Report what landed, what is open and what the user must do.

## Delegates

Every agent you start, for a run or a single lookup, is a T3 Code delegate (`delegate_task`): it shows in the user's sidebar, T3 Code resumes it after a usage limit, and you can cancel it. Its brief's first line has it load its skill: `worker`, or `scout` and `researcher` for lookups.

- **Role and tier**: a worker is `role: "implementation"` on the `deep` tier at effort `high`; a scout or researcher is `role: "research"` at the tier and effort its skill names.
- **Target**: call `orchestrator_capabilities` once per thread, before the first `delegate_task`. Look the tier up in the Model tiers table of the user's global instructions (a project's `docs/agents/` may override it), take that model's ID from `orchestrator_capabilities` for your own provider, and pass it as `target.model` with `target.providerInstanceId`, and the effort under the effort option that model lists, in `target.options`. When your provider's usage is near its limit, use the other provider's model for the same tier. A provider or model that isn't listed is a question for the user, not a substitution.
- **Checkout**: a worker gets `isolation: "worktree"`, its own checkout; a scout or researcher keeps the default, yours.
- **Waiting**: `mode: "wait"` only for a delegate whose result your next step needs; a wait that times out leaves it running, so follow its `next`. Start the rest async and follow each one's `next` until it reports. Never poll: no `task_status` loop, sleep or watcher. End your turn only when no delegate you started is running.
- **Stopping**: `task_cancel` a delegate you replace or no longer need, never `t3_thread_interrupt` on its thread.
- **Fresh**: every task, retry, fix round, review or re-check is a new `delegate_task`, briefed with the original brief, each later directive, and the prior report and branch; never resume a delegate with `t3_thread_send`. A second opinion is the same brief on the other provider at the same tier.

## Liveness

A harness can mark an agent failed while it is still working, and a successor that takes over its worktree overwrites the first's files. Before relaunching a task, look in its worktree for files changed in the last 10 minutes:

```sh
find <worktree> -mmin -10 -not -path '*/.git/*' -print -quit
```

A hit means the old agent may be alive: wait for its report or cancel it first, and check again.

## Seams

A **seam** is a shared module two tasks may both change: a common function, a lookup, an interface. Workers changing one at once each rewrite it for their own needs, and the later one throws its version away. When a task's seams overlap a running or launching task's, settle each before launch:

- **Serialise**: launch it after the other lands.
- **Own**: the seam goes in one task's owned files; brief the other to build on that task's branch.
- **Reconcile**: launching both at once, write the same rule into both briefs ("the later landing keeps `<signature>` and adapts its callers").

Record each task's seams in the task table, and the settlement as a decision.

## Worktrees and landing

The main checkout stays on its branch, the **base**. Never switch it or commit task work in it: the user works there.

T3 Code makes each worker's worktree under `~/.t3/worktrees/<project>/`, unlocked, on a branch it names, and cleans up old and unused ones. The worker keeps that branch, since T3 keeps reporting it after a rename, and its PR title carries the ticket number.

- **Base**: T3 branches the worktree from your checkout's commit, so put that at the base's tip before each launch: fetch, then `git merge --ff-only <remote>/<base>` when your checkout is on the base, or `git checkout --detach <remote>/<base>` in a checkout of your own. When neither fits (the user's checkout on another branch), or the task builds on other work (a pushed branch, a non-default base), name that base in the brief: the worker resets its branch onto it first.
- **Install**: T3 installs nothing unless the project has a setup script with `runOnWorktreeCreate`, so the brief's first step is the project's install (`bun install --frozen-lockfile` for a Bun lockfile, or its setup command).
- **Machine**: a delegate on a linked machine gets no worktree; it runs in that machine's main checkout. Run the orchestrator on the machine its workers use, and to move a run, hand your thread off (`t3_thread_handoff`).
- **Relaunch**: a fresh delegate gets a fresh worktree. After the [liveness check](#liveness), brief it with the old worktree's path and branch: it commits what is left there and takes that branch's work. T3 cleans up the old worktree.
- **Land** each task's branch with [scripts/land.sh](scripts/land.sh), from your checkout, by [references/landing.md](references/landing.md): its options, its refusals, and projects that land through a PR's own checks. It removes the landed worktree and branch.
- Afterwards, delete the task's scratch output outside the repo (renders, builds, logs): worktrees and renders fill disks within days.

## Review

Read each task's diff before landing it, against its done criterion and the project's coding standards, for the simplest change that works and its wiring across files. The checks cover syntax and mechanics; you cover consistency and behaviour. Send a real defect to a fresh worker with that defect alone, and file anything else as a one-line issue.

Review a **spec** once, when its last task lands: run the `code-review` skill against the spec's recorded start, so one review sees the whole of its diff. Plan each finding you confirm as a task, or file it as a one-line issue when it falls outside the spec.

Before landing a new or changed 3D asset, run the measured checks in the `blender` skill's review with a fresh `worker`. Brief the worker with the task, concept, files and project review rules. Require the verdict from whoever the project assigns visual judgment to, and follow the project's rules for any images.

## Questions

Settle a decision in this order:

1. **Defaults**: the project's docs, the record's earlier decisions, or a convention, chosen and recorded.
2. **The user**, for a call that is theirs (taste, scope, money, anything irreversible or outward-facing) or one you can't make with confidence. Ask one standalone question with your recommendation, and record it. Keep the work it doesn't block running.
   - **The user is active in your thread**: ask there; an answer comes in minutes, not hours.
   - **Otherwise**: put it on its ticket labelled `ready-for-human` (or the record's open questions), and tell the user.

A worker asks on its ticket; relay its question the same way. Record each answer, with who gave it, on its ticket (removing `ready-for-human`) and in the run's decisions: the ticket stays the record wherever it was asked.

## Progress

Tell the user one line per state change, naming the task: launched, landed, blocked, failed, or a question for them. When they ask for status, show the record's task table.
