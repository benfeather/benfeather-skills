# benfeather-skills

Ben's agent skills, shipped as one plugin for Claude Code and Codex. Each skill lives at `skills/<name>/SKILL.md`, and the folder name is the skill's `name`.

## Writing skills

- Load the `writing-for-agents` skill before creating or editing a skill, or this file.
- `.library/` holds upstream copies of mattpocock and pstack: read-only reference, git-ignored. Adapt from it into `skills/`; edit the adapted copy, never the library.
- A skill adapted from upstream keeps a one-line credit to its source at the end of its `SKILL.md`. Both upstreams are MIT.

## Releasing

The version and description are copied across four manifests and change together: `package.json`, `plugin.json`, `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`.

## Done

`bun run check` is green. Fix formatting with `bun run fmt:fix`.
