# benfeather-skills

Ben's agent skills, shipped as one plugin for Claude Code and Codex.
Each skill lives at `skills/<name>/SKILL.md`, and the folder name is the skill's `name`.

## Tools

`godot-cli` and `blender-cli` (`packages/`) are tools: reusable programs that agents, not humans, run across many projects. A tool automates a task agents do often that is long, complex or error-prone by hand. It stays project-agnostic, though one ecosystem (Godot, Blender) is fine. One-off scripts and thin wrappers over a CLI such as `git` or `gh` belong in a skill instead.

- **Earn its keep:** a feature stays only while what it saves outweighs both its complexity and the manual alternative (a git command, a documented convention, a step done by hand). Weigh this when you design a feature, and again whenever you fix one. The sharpest sign a feature has failed is a fix that keeps adding state, or that keeps failing review on new edge cases.
- **Never the bottleneck:** an agent waits on every call, so a tool adds next to nothing to the work it wraps. Help, listings and mistakes are answered without starting an engine, each command loads only its own code, and a git call or a probe is made once. A change to a call's path is measured before and after with `scripts/call-overhead.py`, and a cost it adds over about 50 ms is cut or explained.
- **Agent-shaped:** a tool's output is a structured result with a short text summary. A feature that serves only a person at the keyboard is out of scope.
- **Out of scope:** to close an issue outside what a tool is for (the definition above, and its README's opening), comment with the reason, file the work where it belongs (another tool, a skill, the project's own repo) and link it, then close it as not planned, labelled `wontfix`. An issue that challenges what a tool is for goes to Ben, labelled `ready-for-human`.
- **Dropping a feature:** a feature that fails to earn its keep is proposed for dropping, naming the manual alternative and the code it removes. Drop it on Ben's word, and document the alternative in the tool's README.

## Agent skills

### Issue tracker

GitHub issues on `benfeather/benfeather-skills`, through `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels, each named for its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.

### Landing

A PR per ticket to `master`, from a worker's T3 Code worktree, merged when the gate is green. See `docs/agents/landing.md`.
