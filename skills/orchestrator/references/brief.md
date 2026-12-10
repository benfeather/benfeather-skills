# The brief

Every token in a brief is paid again on each of the worker's turns, so it carries only what this task needs. The `worker` skill holds the protocol (checkpoints, checks, blockers, its report) and the project's AGENTS.md is loaded already; a brief that restates them pays twice.

Open with "Load the `worker` skill.", then name, in this order:

- **Task**: its slug, its ticket if it has one, and the one concern it settles.
- **Where**: the base, and whether to reset onto it (a base other than the commit T3 branched the worktree from); the install to run first; for a relaunch, the predecessor's worktree path and branch. Where to checkpoint: the ticket, or `.agents/worklogs/<task-slug>.md` in the worktree.
- **Owned files**: the files and directories it may change. Key files by path (and function or class), not by description.
- **Seams**: each shared seam it touches, which task owns it, and the reconcile rule if both run at once.
- **Skills**: the ones to load first, from the project's AGENTS.md mapping of work to skills, and `coding-standards` for any task that changes code.
- **Rules**: the one doc section that holds its rules, by path and heading.
- **Choices**: the decisions and defaults it may make itself, and the ones it reports instead.
- **Goal**: the end goal it runs to, and the milestones it checkpoints on the way.
- **Done when**: the end goal's checkable criterion, and the narrow checks to run. In a Godot project those are the ones its change reaches (the `godot` skill's `references/verify.md`, scope); the full drawn set belongs to landing.
- **Resources**: any exclusive resource it holds, and when to release it.
- **Context**: a predecessor's findings as two lines and a path. For a fresh worker after a stop, that is its last checkpoint.
- **Attempts**: for another version of the same work, its lines from the record's attempt ledger, and which attempt this is.

A worker can't hear from you once it starts. When it depends on unlanded work, launch it after that lands, or brief "once `<branch>` is on the base, rebase onto it and run `<check>`".
