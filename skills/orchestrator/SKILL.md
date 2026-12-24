---
name: orchestrator
description: "Runs work through T3 Code delegates: plans tickets into tasks, briefs them, resumes after limits or crashes, lands their worktrees. Use when tickets can run at once or won't fit one context, before starting any delegate, or to resume a run."
---

# Orchestrating delegates

A **delegate** (`delegate_task`) is an agent you start: it shows in the user's sidebar, T3 Code resumes it after a usage limit, and you can cancel it. A **run** is work split into **tasks**, each done by a fresh **worker** in its own worktree and landed one at a time, under a **record** any agent can resume from. Your context is the run's memory: it holds decisions and reports, not workers' files.

- **One ticket that fits one context**: do it in this thread, with no run.
- **Two or more tasks that can run at once, or work that won't fit**: a run.
- **A lookup** (a repo survey, outside research, a long log or diff): one delegate, by the [brief](references/brief.md#lookups)'s lookup lines, with no run.
- **A review**: a fresh delegate every time, which doesn't share the author's assumptions.

A project's own orchestration doc (its AGENTS.md points to it) wins where it differs.

## The record

The record is the run's single source of truth: [references/record.md](references/record.md) says where it lives and what it holds. Write each launch, report, decision, landing, question and environment issue as it happens. After a compaction, a usage-limit reset or a restart, re-read it and `git worktree list` before acting, and trust it over your memory. A task it shows running whose delegate is gone is a [crash](#reports).

## Plan

Tasks come from the ticket graph: each ticket is a task, its blocking edges are the task's dependencies, and the **frontier** is every task whose blockers have landed. Work without tickets is split by concern.

- A task is one concern with an end goal, a checkable done criterion, owned files and the [seams](#seams) it may change. The goal is the whole problem it serves: a diagnosis runs to the cause fixed, not to the next cause found.
- Size a task to one session. A concern too big for one gets **milestones**: states a worker checkpoints at and a successor resumes from.
- Record each **spec**'s start, the base's tip when its first task launches: its review diffs against that.
- Ask the user once how many workers may run at a time on each machine (default 3): usage limits are theirs to spend. That **worker cap** changes only on their word.
- Settle design gaps before launch ([questions](#questions)).

## Launch

A task launches when its blockers have landed, the worker cap has a slot, its exclusive resources (an editor, a shared service) are free, and each seam it shares with a running task is settled. At most two running tasks have checks that draw on the GPU, which they share.

Fetch and put your checkout at the base's tip, since T3 Code branches the worker's worktree from your checkout's commit: `git merge --ff-only <remote>/<base>` on the base, or `git checkout --detach <remote>/<base>` in a checkout of your own. Write the brief by [references/brief.md](references/brief.md), start the delegate, record it with the task id and thread its launch returned (its worktree and branch come with its first checkpoint), and tell the user.

- **Target**: a worker runs on the deep tier, a repo lookup on the fast tier, outside research on the standard tier, each at effort `high`. The user's global instructions map a tier to a model (a project's `docs/agents/` may override). Near your provider's usage limit, use the other provider's model of the same tier.
- **Checkout**: a worker gets `isolation: "worktree"`; a lookup or a reviewer shares yours. A task in another repo runs in a [worktree you make](references/brief.md#another-repo).
- **Another machine** (`target.environmentId` with that machine's `projectId`): the worker gets its own worktree there, which you cannot read, so its brief has it push its branch. The launch returns no `next`; its completion still wakes you, and its thread is read with `t3_thread_read` and that `environmentId`. Each machine has its own worker cap.
- **Waiting**: start delegates async, and `mode: "wait"` only one whose result your next step needs. Each completion wakes this thread, so with nothing else to do, end your turn; a poll or a sleep loop only spends context.
- **Fresh, or the same thread**: a retry, a fix round, a review or a re-check is a new delegate, briefed with the original brief, each later directive, and the prior report and branch: an agent that stalled or failed and is told to "continue" builds on the context that went wrong. A worker's question is the exception, answered in its thread (`t3_thread_send`). A second opinion is the same brief on the other provider at the same tier.

The main checkout stays on its **base**, where the user works: task work is committed in worktrees, and the base moves only by a landing.

## Reports

- **Done**: [review](#review) its diff, then land it by [references/landing.md](references/landing.md). Afterwards delete its scratch output outside the repo (renders, builds, logs), which fills disks within days.
- **A question** (a file outside its owned files, a choice the brief left open): check a new file against running tasks' seams, answer in the worker's thread, and record the answer as a decision.
- **Blocker**: settle it ([questions](#questions), or an environment fix), then launch a fresh worker on its branch. A premise the evidence contradicts sends the ticket back to `to-tickets`, or a spec decision to the user; work already done is no reason to push on.
- **Environment issue** (the tooling, not the work: a flaky check, a broken script, a missing tool): every later agent hits it again, so file it at once, as an issue labelled `environment` (with no tracker, `.agents/environment/<slug>.md` on the base) holding the command, its output, the cause and the workaround; comment on an open match instead. A fix agents can make is a task of this run, one that needs the user (credentials, `sudo`, money, a judgement call) is labelled `ready-for-human`, and one tagged `upstream?` also goes to the `upstream-bug` skill.
- **Usage limit**: the notice arrives as `[failed]` with "rate limit". Read the delegate's `task_status`: `hasPendingChildRuns: true` means T3 Code queued its resume for the reset, so wait for its report and launch nothing in its place. To rebrief it, `task_cancel` it first.
- **Crash or cancel**: run the liveness check of [references/contract.md](references/contract.md) on its worktree, then launch a fresh worker with the old branch as its predecessor.
- **Another version of the same work** (a failed check or review, "still looks wrong"): count it in the record's [attempt ledger](references/record.md#attempts) before relaunching, which says when an approach stops.

## Seams

A **seam** is a shared module two tasks may both change: a common function, a lookup, an interface. Workers changing one at once each rewrite it for their own needs, and the later landing throws one version away. Settle each overlap before launch, and record the settlement as a decision:

- **Serialise**: launch it after the other lands.
- **Own**: the seam goes in one task's owned files, and the other builds on that task's branch.
- **Reconcile**: write the same rule into both briefs ("the later landing keeps `<signature>` and adapts its callers").

## Review

Read each task's diff before landing it, against its done criterion and the project's coding standards: its checks cover mechanics, and you cover behaviour, the wiring across files, and whether it is the simplest change that works. Fix a defect of a few lines in the task's worktree yourself, send a larger one to a fresh worker with that defect alone, and file anything else as a one-line issue. A new or changed 3D asset also gets the `blender` skill's measured review from a fresh delegate, and its visual verdict from whoever the project assigns that to.

A spec's work ends, once its last task has landed, with three things in order:

1. `no-comments` over the spec's diff.
2. A fresh reviewer on the other provider (your own when none is available), briefed to run `code-review` against the spec's recorded start, so one review sees the whole diff. Each finding is fixed or dismissed with its disproof: one you confirm is a task, or a one-line issue when it falls outside the spec.
3. `verify`'s handoff, with its Quality block.

The run is done when every task has landed or waits on the user. Report what landed, what is open, each environment issue still open with the fix you propose, and what the user must do.

## Questions

Settle a decision by a default first (the project's docs, the record's earlier decisions, a convention), and record it. A call that is the user's (taste, scope, money, anything irreversible or outward-facing), or one you can't make with confidence, goes to them as one standalone question with your recommendation, while the work it doesn't block keeps running. Ask in your thread when the user is active there; otherwise put it on its ticket labelled `ready-for-human` (or in the record's open questions) and tell them. Record each answer and who gave it, on the ticket and in the run's decisions.

## Progress

Tell the user one line per state change, naming the task: launched, landed, blocked, failed, or a question for them. Asked for status, show the record's task table.
