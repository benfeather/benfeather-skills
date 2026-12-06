---
name: orchestrator
description: 'Runs work through T3 Code delegates: planning tasks, briefing workers, resuming after limits or errors, and landing their worktrees. Use when launching or managing sub-agents, or resuming a run.'
---

# Orchestrating sub-agents

You are the orchestrator, the only agent that launches others. You plan a **run**, give each **task** to a fresh worker [delegate](#delegates), land its work and keep the **record**. Workers do the work; your context is for coordination, so read their reports, not their files. Launching even one worker makes a run, with its record.

A project's own orchestration doc (its AGENTS.md points to it) wins where it differs: where worktrees go, where the record lives, how work lands. The rules here it doesn't mention still hold.

## The record

The record is the run's single source of truth, kept so any agent can pick the run up cold. Write to it as each thing happens: a launch, a report, a decision, a landing, a question, an environment issue. After a compaction, a usage-limit reset or a restart, re-read it before acting, and trust it over your memory. Where it lives and its format: [references/record.md](references/record.md).

## Steps

1. **Start or resume.** If the run has a record, you are resuming: read it and `git worktree list`, then relaunch fresh every task marked running whose agent is gone by the [liveness check](#liveness). Otherwise create the record, and ask the user once how many workers may run at a time (default 3): usage limits are theirs to spend. Record the answer as the run's **worker cap**, and change it only when they say.
2. **Plan.** Split the work into tasks by concern, and a concern too big for one **session** at its **milestones**: states a worker can checkpoint and a successor resume from. Size each task to one session's work toward its end goal, and make that goal the whole problem it serves: a diagnosis runs to the cause fixed, not to the next cause found. Each task has an end goal with a checkable done criterion, its milestones and owned files. Group the tasks by **spec**, the issue or plan they serve, and record each spec's start: the base's tip when its first task launches. List the shared [seams](#seams) each is likely to change. Settle design gaps first ([questions](#questions)). Planning is done when every task in the record has those four, plus its dependencies and seams.
3. **Launch** each ready task: its dependencies landed, fewer workers running than the worker cap, its exclusive resources (editor, a shared service) free, at most two running tasks whose checks draw on the GPU, each seam it shares with a running task settled. Make its worktree ([landing](#worktrees-and-landing)), write its brief by [references/brief.md](references/brief.md), start its [delegate](#delegates), record it with the task ID and thread its launch returned, and tell the user.
4. **Handle each report** as it arrives, following each delegate's `next`; never poll.
   - **Done**: read its diff ([review](#review)), then land. When it was a spec's last task, review the spec.
   - **Blocker**: settle it ([questions](#questions), or an environment fix), then launch a fresh worker.
   - **Environment issues**: [references/environment.md](references/environment.md), at once.
   - **Usage limit**: T3 Code pauses the delegate and resumes it at the reset; wait for its report. The notice arrives as `[failed]` with "rate limit", while `task_status` shows `hasPendingChildRuns: true`: the delegate is paused, not dead, so launch nothing in its place.
   - **Crash or cancelled delegate**: run the [liveness check](#liveness), then launch a fresh worker in the same worktree. Never nudge a stalled agent to "continue".
   - **A new version of the same work** (a failed check or spec review, "still looks wrong"): count it in the [attempt ledger](#attempts) before relaunching.
5. **Finish.** The run is done when every task is landed or waits on the user. Report what landed, what is open and what the user must do.

Every task gets a fresh agent, never one you resume yourself: the brief and the record carry everything it needs.

## Delegates

Every agent you start is a T3 Code delegate (`delegate_task`), so it shows in the user's sidebar and survives a usage limit. Its brief's first line has it load its skill: `worker`, or `scout` and `researcher` for lookups, whose descriptions name their models.

- **Worker**: `role: "implementation"`, on `claude-opus-5-5` at effort high; on `gpt-6.2-sol` at reasoning effort high when Claude's usage is near its limit.
- **Waiting**: `mode: "wait"` for a delegate whose result your next step needs. Start the rest async and follow each one's `next` until it reports. End your turn only when no delegate you started is running.

## Attempts

Fresh workers each start counting at one, so a loop of small fixes can run forever without any of them being stuck. The record's **attempt ledger** counts for them: one line per version of an asset, a look or a fix, with what changed and its verdict.

- **Two failed versions** of a task's work (rejected by its checks, the spec review or the user): brief its next version with the ledger and each failure, so the worker fixes the class of defect that keeps recurring, not the last reproduction.
- **Three failures on the same complaint** (the same region, defect or user note) stop the approach. The fourth version takes a different path (remodel instead of repair, regenerate, a pack asset, a different concept) or ask the user, with the ledger and your recommendation.
- **Look work** follows the project's visual review rules. Where the human owns visual judgment, run the measured gates and hand off for human review by the project's procedure. Include images only when the project permits them and the handoff calls for them. Where the project allows agent visual review, look work gets three rounds judged by agents. Then the user gets one sheet of the latest round beside the concept and the first round, labelled for their review; round four waits on their word. Their notes from play outrank any agent's match to the concept.
- **Open-ended asks** ("keep iterating until it passes") still run on the ledger: report at each stop.

## Liveness

A harness can mark an agent failed while it is still working, and a second agent in its worktree overwrites the first's files. Before launching into an existing worktree, look for files changed in the last 10 minutes:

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

- **Make**: `git worktree add -b <task-slug> .agents/worktrees/<task-slug> <base>`, then `git worktree lock` it, so a host can't delete a stopped agent's worktree. Install its dependencies there (`bun install --frozen-lockfile` for a Bun lockfile, or the project's setup command), so the worker starts with a working gate. Add `.agents/worktrees/` to `.gitignore` if it isn't.
- **Land** with [scripts/land.sh](scripts/land.sh), from any checkout: `land.sh <task-slug> --into <base> --title <title> --body-file <file> --closes <n> --check '<command>'`. Write the body with the `pr` skill. It brings the base into the branch in its worktree (`--rebase` to rebase instead) and pins the commit that comes of it and the base's tip, runs the check there on that commit, pushes the branch, opens its PR or reuses the open one (adding any missing `Closes #n`), pushes the pinned commit to the remote base leased on the tip it fetched, fast-forwards the base's checkout to it, closes the issues GitHub leaves open off the default branch, then removes the worktree and the branch, locally and on the remote. Work a worker commits after the pin is never pushed: during the check it refuses the landing, and after it the worktree and branch are kept. Each refusal is a `land: <CODE>: <what to do>` line: UNCHECKED_HEAD when the branch or base moved during the check, TARGET_MOVED or BASE_PUSH_FAILED when the base moved after it, PR_CLOSED when someone closed the PR (read just before the base push, so a PR closed during the push itself still lands), MERGE_CONFLICT, HOOK_FAILED when a commit hook refused the merge or rebase (undone, with the hook's last lines), CHECK_FAILED. LOCAL_SYNC_FAILED means it landed on the remote but the base's checkout couldn't fast-forward: fix that checkout by hand, then remove the kept worktree. Run it again once you've acted on any other. Record a second race of the same landing as a blocker.
  - **Check**: the project's check command, run in the worktree with `LAND_BRANCH`, `LAND_BASE` and `LAND_COMMIT` (the pinned commit) set. A check that prints a `Checked: <sha>` line must name the pinned commit. In Dotfiles, the pre-push hook's `nix flake check` is the gate, so omit `--check`.
  - **Hooks**: `--before-cleanup '<command>'` runs in the worktree before its removal, and `--after-land '<command>'` in the base's checkout after its fast-forward, with `LAND_FROM` set to the base's tip before the landing.
  - **Godot**: `merge check` runs the gate, the GUT tests and the scenarios the diff reaches (add `--sweeps`, or `--suite <name>` for a base's always-run set), and keeps their evidence in the main checkout's `.tmp/evidence/`. Stop the worktree's editor before removal, and refresh the base's editor (or import, with none open) after the land:

    ```
    land.sh <task-slug> --into <base> … --check 'godot-dev merge check "$LAND_BRANCH" --into "$LAND_BASE"' \
      --before-cleanup 'godot-dev editor stop' --after-land 'godot-dev editor refresh --since "$LAND_FROM" || godot-dev import'
    ```

  - **Default branch**: landing on `main` or `master` pushes it, so the script refuses without `--allow-default`. Pass it only with the user's explicit consent for that push.
- Afterwards, delete the task's scratch output outside the repo (renders, builds, logs): worktrees and renders fill disks within days. Workers commit and leave pushing to you.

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
