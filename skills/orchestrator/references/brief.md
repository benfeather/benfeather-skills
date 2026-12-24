# The brief

A delegate knows only its brief and what the brief points to, and pays for each of its tokens again on every turn. State the goal, the done criterion and the constraints. Leave out how to work, and anything the contract or the project's AGENTS.md already says.

## The contract line

Every brief opens with this line, with the delegate's own skills root:

> Read `<root>/benfeather-skills:orchestrator/references/contract.md` first: it binds this task. If it will not open, say so and stop.

`<root>` is `~/.claude/skills` for a Claude delegate and `~/.agents/skills` for any other provider. Write `~`, not your own absolute path: the home folder differs by machine. Recovery depends on every agent following the same text, so a brief points to the contract and quotes or summarises none of it. A delegate that reports it missing is on a machine with an older plugin: run the task where it opens, and tell the user.

## What it names

After the contract line, in this order, leaving out what doesn't apply:

- **Task**: its slug, its ticket, and the one concern it settles.
- **Where**: the base, the install, a predecessor ([where](#where)), and where to checkpoint: the ticket, or `.agents/worklogs/<task-slug>.md` in the worktree.
- **Owned files**: the files and folders it may change, by path (and function or class), not by description.
- **Seams**: each shared seam it touches, the task that owns it, and the reconcile rule when both run at once.
- **Skills**: the ones to load first, from the project's AGENTS.md mapping of work to skills. A task that changes code also names `coding-standards`, to load before writing code, and `verify`, to load before calling the work done.
- **Rules**: the one doc section that holds its rules, by path and heading.
- **Choices**: the decisions it may make itself, and the ones it reports instead.
- **Goal**: the end goal, and the milestones it checkpoints on the way.
- **Done when**: the goal's checkable criterion, and the narrow checks to run. In a Godot project those are the ones its change reaches (the `godot` skill's `references/verify.md`, scope); the full drawn set belongs to landing.
- **Resources**: any exclusive resource it holds, and when to release it.
- **Context**: a predecessor's findings as two lines and a path, or after a stop its last checkpoint. For another version of the same work, its lines from the attempt ledger, and which attempt this is.

A worker hears from you only when it asks. When it depends on unlanded work, launch it after that lands, or brief "once `<branch>` is on the base, rebase onto it and run `<check>`".

## Where

T3 Code starts a worker in a fresh worktree branched from your checkout's commit.

- **Base**: the branch the work builds on. When that isn't your checkout's commit (it couldn't move there, or the task builds on a pushed branch), say so: the worker resets onto it.
- **Install**: the project's install command. T3 runs none unless the project has a setup script with `runOnWorktreeCreate`. Where an install script such as `prepare` installs git hooks, add `--ignore-scripts`: every worktree shares the main checkout's `.git`, so a worker's install would change the hooks the user's checkout runs.
- **Predecessor**, for a relaunch: the old branch, and the old worktree's path if it still exists. A fresh delegate gets a fresh worktree, and the branch outlives the old one.
- **Another machine**: its worktree is on that machine, where you cannot read it. Brief it to push its branch at each checkpoint, and fetch that branch to review and land it.

## Another repo

T3 makes worktrees only in your thread's project: `delegate_task` refuses another `target.projectId` on this machine. For a task in another repo, make its worktree yourself, by that repo's conventions where it has them, else:

```sh
git -C <repo> worktree add -b <task-slug> .agents/worktrees/<task-slug> <base>
```

Exclude `.agents/worktrees/` in that repo if it isn't already. Launch the worker in the shared checkout, and name the worktree's path and branch in **Where**: it works and commits there. T3 never removes this worktree: `land.sh` does once the task lands, a PR landing leaves it to you, and a stopped task's successor works in it.

## Lookups

A lookup's brief is the contract line, its questions, and one of these, which carry what a delegate would not do unprompted:

- **The repository** (fast tier): "Answer each question from this repository's code and docs, and leave the tree as you found it. An answer rests on code you read, the definition then its callers, not on a name or a comment. Look past the main language's files: config, build and data files, generated code, docs. Done when every question has evidence or a record of where you looked. Report a heading per question, its answer first; each fact with its `file:line`, marked **read** or **inferred**; each answer that rests on a dynamic reference (reflection, a string lookup, runtime registration), which a text search misses; and anything unasked that would change an answer."
- **Outside sources** (standard tier): "Answer each question from primary sources, at version `<the one the project uses>`: official docs and source first (Context7 for a library, then its own docs site), then changelogs and release notes, then maintainers' issues and discussions. A blog or forum post is a lead to confirm. Read the pages, not the search snippets, and search GitHub with specific terms: a one-word query can come back nearly empty though the text is there. Done when each question has a cited answer or a record of the sources you searched. Report a heading per question, its answer first; each finding with the URL it rests on, marked **read** or **inferred**; versions and dates wherever the answer depends on them; and anything unasked that would change an answer."

## Our own tools and skills

When a report, or your own run, shows one of our tools or skills misleading an agent, slowing it or making it script around it, file an issue where its fix lands (these skills, `godot-cli` and `blender-cli`: `benfeather/benfeather-skills`), naming what was run, what happened and what was expected. Search first and comment on a match.
