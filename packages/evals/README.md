# skill-evals

`@benfeather/skill-evals` installs the `skill-evals` command; in this repo, `bun run evals` runs it from source. `skill-evals run` runs one task fixture under one condition, once, in a headless agent CLI, and writes a run folder recording what happened.

```sh
CLAUDE_CODE_OAUTH_TOKEN=… bun run evals run \
  --fixture packages/evals/fixtures/tasks/synthetic-greet \
  --condition packages/evals/fixtures/conditions/greeting-style \
  --harness claude --tier standard --effort medium \
  --runs packages/evals/.tmp/runs
```

- **Fixture**: a folder with `fixture.json` (`repo`, a path `git clone` accepts, relative to the folder; `commit`, the full id the run starts from; `checks`, each a `name` and a shell command `run` in the worktree; `keep`, the keep rule), `prompt.md`, the prompt verbatim, and `rubric.md`, what the grader judges by. `src/load-fixture.ts` reads it.
- **Condition**: a folder with `skills/<name>/` per skill and `AGENTS.md` for user-level instructions, both optional, so an empty folder is the no-skills condition. `src/load-condition.ts` reads it.
- **Built conditions**: `--condition none|upstream|ours` builds the condition every skill is judged against, from the pins in `conditions/sources.json`. upstream is Matt Pocock's skills (those his plugin manifest lists) and pstack (every folder in `cursor/plugins`'s `pstack/skills`), each fetched at its pinned commit; ours is the skills folder `--skills` names (default: `skills/` at the root of the current repo) at its repo's HEAD, refused while that folder has uncommitted changes. Each skill is namespaced `<source>:<name>`, as installed, and all three get the minimal `conditions/AGENTS.md`. `--plant <skill-dir>` adds a skill as it is, naming the condition `<name>+<skill>`. `src/build-condition.ts` builds them.
- **Canary**: `scripts/canary.sh <harness> <runs>` plants `fixtures/skills/canary-7c1e` in ours, runs the synthetic fixture under ours, none and upstream, and passes only when the canary shows in ours' activation log or transcript and in neither other run's. It makes real runs.
- **Isolation**: each run clones the repo at the pinned commit into a temporary folder outside any repo, and builds a sandbox HOME holding only the condition (`src/build-sandbox.ts`). `HOME` and the harness's config variable (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) point into it, and the environment keeps only `PATH`, locale, `TMPDIR`, TLS roots and the credential, so no parent session or global config carries over. Each harness's bundled skills and MCP servers are turned off. Both folders are deleted after the run.
- **Credentials**: passed through from the environment, never written. Claude takes `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or `ANTHROPIC_API_KEY`, since its keychain login is keyed to the config dir. Codex takes `CODEX_API_KEY` or `CODEX_ACCESS_TOKEN` (a personal access token); with neither set, it runs on the ChatGPT login in `~/.codex/auth.json` (or `$CODEX_HOME/auth.json`), which the sandbox links rather than copies, so a token refresh writes back to the real login. Nothing else from `~/.codex` is linked or copied. Codex saves a refresh by renaming a temp file over the link's target, keeping the link; `scripts/probe-auth-link.sh` checks that against the installed Codex.
- **Harnesses**: one adapter each in `src/harnesses/`, behind the `Harness` interface in `src/harness.ts`: tier→model map, home layout, credential variables, command line and transcript parser.
- **Run folder**: `<runs>/<fixture>/<startedAt>-<harness>-<condition>/` holds `run.json` (`RunRecord` in `src/run-record.ts`: model, the commit of each skill source the condition was built from (`revisions`), turns, tokens, cost, exit code, and the skills and MCP servers the harness reported at start), `activation.json` (each skill file the agent opened, read from its tool calls), `transcript.jsonl`, `stderr.log` and `diff.patch` (the change against the pinned commit, untracked files included).
- **Synthetic repo**: `fixtures/tasks/synthetic-greet/repo.bundle` is built by `scripts/make-synthetic-repo.sh`, which fixes author and dates so the commit id never changes.

## Scorecard

`skill-evals scorecard --fixture <dir> --runs <dir>` grades every run of a fixture and writes `scorecard.json` and `scorecard.md` beside its run folders (`src/grade-fixture.ts`).

- **Pre-registration**: each run records `registration`, a digest of the fixture's rubric, keep rule and checks (`src/registration.ts`). Grading refuses a fixture when any run's digest differs from the fixture's now, so none of them can be tuned to the results.
- **Cohorts**: runs are graded against others of the same harness, model and effort.
- **Checks first**: each run's diff is replayed on a fresh clone at the pinned commit and the fixture's checks run there (`src/run-checks.ts`).
- **Blinded grader**: the other provider's harness on its standard tier (`graderFor` in `src/harnesses/all.ts`), run headlessly with no skills in an empty repo, judges each pair of runs from different conditions, once in each order so a preference for A or B cancels out (`src/grade-cohort.ts`). It sees the task, the rubric and the two diffs, stripped of agent notes (`.agents/`), blob and commit ids, refs, and every condition, skill, harness, model and run folder name (`src/grader-input.ts`), and writes `{"better": "A" | "B" | "tie", "reason": …}` to `verdict.json`. Each judgement's full input is kept in `scorecard.json`.
- **Scores**: a run's score is its share of pairwise wins, ties counting half. Per condition the scorecard reports the median score and its spread (highest less lowest), the check pass rate, median turns and tokens, and the activation rate (`src/scorecard.ts`).
- **Keep rule**: `{"baseline": "none", "margin": 0.2}` keeps a condition's skills when it passes at least as large a share of checks as the baseline and its median score beats the baseline's by the margin.
- **Self-test**: `scripts/self-test.sh <harness>` runs the synthetic fixture 3 times each under no skills and under `fixtures/conditions/useless-skill`, grades them, and fails unless the useless skill is cut.

## Package

`bun pm pack` builds `src/cli.ts` with `bun build --target bun` into `dist/cli.js` (zod bundled, so the package has no dependencies) and packs it with `conditions/` and `fixtures/`, which it finds beside `dist/`. The harness spawns no script of its own, so the CLI is the only entry point. `bun run test:tarball` (part of `bun run check`) packs the package, installs the tarball into a scratch project outside the repo, and runs `skill-evals --help`, a scorecard of prepared runs of the shipped synthetic fixture, and `ours` builds from a clean and a dirty skills folder, all without a credential or a model call.
