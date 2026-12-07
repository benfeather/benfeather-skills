# #69: strip repo skills, refuse before the run, scrub run paths

## Findings

- Project skill folders, from `packages/evals/scripts/probe-project-skills.sh` ($0: no credential for Claude, `skills/list` for Codex), claude 2.1.337 and codex-cli 0.174.0, each loaded from the run's folder and every folder up to the repo root:
  - Claude: `.claude/skills` (init event `skills`), `.claude/commands` (init event `slash_commands` only). Not `.agents/skills`, though the binary names it.
  - Codex: `.agents/skills`, `.codex/skills`.
  - Neither: `.cursor/skills`, `.github/skills`, `.gemini/skills`, `.opencode/skills`, `skills/`.

## Checkpoints

Done: probe script and findings. Next: strip in run-fixture, pre-run listing for Claude, scrub grader paths. Tried and failed: nothing.
