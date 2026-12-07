# #69: strip repo skills, refuse before the run, scrub run paths

## Findings

- Project skill folders, from `packages/evals/scripts/probe-project-skills.sh` ($0: no credential for Claude, `skills/list` for Codex), claude 2.1.337 and codex-cli 0.174.0, each loaded from the run's folder and every folder up to the repo root:
  - Claude: `.claude/skills` (init event `skills`), `.claude/commands` (init event `slash_commands` only). Not `.agents/skills`, though the binary names it.
  - Codex: `.agents/skills`, `.codex/skills`.
  - Neither: `.cursor/skills`, `.github/skills`, `.gemini/skills`, `.opencode/skills`, `skills/`.

## Decisions

- Strip the union of every harness's folders (`PROJECT_SKILL_DIRS` in `harnesses/all.ts`), whichever harness runs, so both harnesses get the same repo; at any depth, since both CLIs walk from the agent's folder up to the repo root and Claude Code discovers nested `.claude/skills`.
- `.claude/commands` is stripped though its entries show only as slash commands, not init-event `skills`: the agent can still invoke them.
- Removal is `git update-index --skip-worktree` plus `rm`: `git status` stays clean, `git add --all` stages no deletion, so the diff and its replay onto the pinned commit are unchanged. The fixture's repo and commit are untouched.
- `SkillsListing.parse` takes the whole `ExecResult`, since Claude's uncredentialed probe exits non-zero by design; each harness decides what a failed listing is.
- Every listing runs with the sandbox env less the harness's `credentialVars`. Claude has no login file, so its listing can't reach a model. Codex's linked `auth.json` stays, but `skills/list` makes no model call.
- `visibleSkills` in run.json: the transcript's when it names them (Claude's real init event), else the listing (Codex). The post-run backstop checks that.
- Grader scrub: any `/…/evals-run-<suffix>` path becomes `<workdir>` (`RUN_WORK_PREFIX` in run-record.ts owns the prefix, shared with `mkdtemp`).

## Evidence

- `scripts/probe-repo-skills.sh .tmp/probe-repo-skills`: claude and codex `none` runs on a repo shipping all five folders: visibleSkills [], strippedSkillDirs all five, empty diff. Exit 0.
- Same script with `PROJECT_SKILL_DIRS` forced empty (one-off, not committed): claude refused `stray-skills: repo-claude`, codex `stray-skills: repo-agents, repo-codex`.
- Mutation checks (one-off): dropping the strip, the pre-run assert, the credential filter, or the skip-worktree each turns tests/run-fixture*.test.ts red; dropping the path scrub turns tests/grader-input.test.ts red.
- `bun run check` exit 0 at 6ba7f31.

## Checkpoints

Done: probe script and findings. Next: strip in run-fixture, pre-run listing for Claude, scrub grader paths. Tried and failed: nothing.

Done: all three fixes, tests, README, $0 proofs, gate green. Next: nothing; the orchestrator lands it. Tried and failed: nothing.

Done: probe script and findings. Next: strip in run-fixture, pre-run listing for Claude, scrub grader paths. Tried and failed: nothing.
