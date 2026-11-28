# godot-dev

## Purpose

Runs a Godot 4 project's development loop for agents: setup and import, the checks and commit gate, GUT tests, scenarios and scene captures, and the editor bridge over MCP. Its engine runs share the machine through dev-runtime.

## Not its job

- **Game design:** the `game-dev` skill.
- **Engine-agnostic git and GitHub workflow:** plain `git` and `gh`, and the `orchestrator` skill. `merge check` keeps only the Godot checks for landing; the push, the PR and the clean-up moved to the orchestrator skill's `scripts/land.sh`, and an agent needing sign-off labels the PR with `gh` by hand ([#346](https://github.com/benfeather/dotfiles/issues/346)).
- **Anything specific to one game:** that game's own repo. Its checks (credits, a wall-clock lint, its game options) are steps in its extension, through `defineVerifyStep` ([#358](https://github.com/benfeather/dotfiles/issues/358)).
- **Engine-agnostic TypeScript tooling:** the project's own tools (oxfmt, Oxlint, tsc, Vitest, Fallow), run by its extension's `defineVerifyStep` steps ([#358](https://github.com/benfeather/dotfiles/issues/358)).
- **Agent session accounting:** dropped, since nothing ran it ([#347](https://github.com/benfeather/dotfiles/issues/347)). The harness's own usage views cover it.
- **A second MCP interface over the CLI:** dropped, since agents called it a few dozen times against thousands of CLI calls, and every session paid for its tool names ([#360](https://github.com/benfeather/dotfiles/issues/360)). Agents run the CLI. The editor bridge (`mcp serve godot`, `mcp call`) stays, as it reaches what only the editor can.
- **A Godot project in a subfolder of its git repo:** refused by name (#295). Such projects are throwaway prototypes, and plain `godot` covers them.

## Benchmarks

`scripts/lfs-fixture.py` builds a 2.1 GB project of LFS textures, and `scripts/staged-timing.sh` times `verify --staged` and in-place `verify` on a one-texture commit in it ([#341](https://github.com/benfeather/dotfiles/issues/341)); delete the fixture after.
