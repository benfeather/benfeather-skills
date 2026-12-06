# benfeather-skills

Ben's agent skills, shipped as one plugin for Claude Code and Codex.
Each skill lives at `skills/<name>/SKILL.md`, and the folder name is the skill's `name`.

## Done

`bun run check` is green. Fix formatting with `bun run fmt:fix`.

## Agent skills

### Issue tracker

GitHub issues on `benfeather/benfeather-skills`, through `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels, each named for its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.

### Landing

A PR per ticket to `master`, from a worktree under `.agents/worktrees/`, merged when the gate is green. See `docs/agents/landing.md`.
