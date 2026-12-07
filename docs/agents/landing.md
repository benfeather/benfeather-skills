# Landing a change

How a ticket's work reaches `master`.

## The gate

`bun run check` is the gate: it runs every check (`package.json` lists them) and a change lands only when it exits 0. When it fails on formatting, `bun run fmt:fix` rewrites the files; rerun the gate after.

CI is the backstop: `.github/workflows/ci.yml` runs `bun run check` on Linux for every push to `master` and every PR, and its status shows on the PR. `land.sh` still runs the gate locally before it merges, so a red CI run means something differs between the two machines, not that the local gate can be skipped.

## Branches and worktrees

- **One ticket, one branch, one PR to `master`.**
- **Workers** do a ticket in their own git worktree under `.agents/worktrees/<branch>/` (gitignored), commit there, and never push.
- **The orchestrator** pushes the branch, opens its PR to `master`, and merges it once `bun run check` is green on it.
