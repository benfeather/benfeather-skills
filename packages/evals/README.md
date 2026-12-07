# evals

`bun run evals run` runs one task fixture under one condition, once, in a headless agent CLI, and writes a run folder recording what happened.

```sh
CLAUDE_CODE_OAUTH_TOKEN=… bun run evals run \
  --fixture packages/evals/fixtures/tasks/synthetic-greet \
  --condition packages/evals/fixtures/conditions/greeting-style \
  --harness claude --tier standard --effort medium \
  --runs packages/evals/.tmp/runs
```

- **Fixture**: a folder with `fixture.json` (`repo`, a path `git clone` accepts, relative to the folder; `commit`, the full id the run starts from; `checks`, each a `name` and a shell command `run` in the worktree) and `prompt.md`, the prompt verbatim. `src/load-fixture.ts` reads it.
- **Condition**: a folder with `skills/<name>/` per skill and `AGENTS.md` for user-level instructions, both optional, so an empty folder is the no-skills condition. `src/load-condition.ts` reads it.
- **Built conditions**: `--condition none|upstream|ours` builds the condition every skill is judged against, from the pins in `conditions/sources.json`. upstream is Matt Pocock's skills (those his plugin manifest lists) and pstack (every folder in `cursor/plugins`'s `pstack/skills`), each fetched at its pinned commit; ours is this repo's `skills/` at HEAD, refused while `skills/` has uncommitted changes. Each skill is namespaced `<source>:<name>`, as installed, and all three get the minimal `conditions/AGENTS.md`. `--plant <skill-dir>` adds a skill as it is, naming the condition `<name>+<skill>`. `src/build-condition.ts` builds them.
- **Canary**: `scripts/canary.sh <harness> <runs>` plants `fixtures/skills/canary-7c1e` in ours, runs the synthetic fixture under ours, none and upstream, and passes only when the canary shows in ours' activation log or transcript and in neither other run's. It makes real runs.
- **Isolation**: each run clones the repo at the pinned commit into a temporary folder outside any repo, and builds a sandbox HOME holding only the condition (`src/build-sandbox.ts`). `HOME` and the harness's config variable (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) point into it, and the environment keeps only `PATH`, locale, `TMPDIR`, TLS roots and the credential, so no parent session or global config carries over. Each harness's bundled skills and MCP servers are turned off. Both folders are deleted after the run.
- **Credentials**: passed through from the environment, never written. Claude takes `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) or `ANTHROPIC_API_KEY`, since its keychain login is keyed to the config dir. Codex takes `CODEX_API_KEY` or `CODEX_ACCESS_TOKEN` (a personal access token); with neither set, it runs on the ChatGPT login in `~/.codex/auth.json` (or `$CODEX_HOME/auth.json`), which the sandbox links rather than copies, so a token refresh writes back to the real login. Nothing else from `~/.codex` is linked or copied. Codex saves a refresh by renaming a temp file over the link's target, keeping the link; `scripts/probe-auth-link.sh` checks that against the installed Codex.
- **Harnesses**: one adapter each in `src/harnesses/`, behind the `Harness` interface in `src/harness.ts`: tier→model map, home layout, credential variables, command line and transcript parser.
- **Run folder**: `<runs>/<fixture>/<startedAt>-<harness>-<condition>/` holds `run.json` (`RunRecord` in `src/run-record.ts`: model, the commit of each skill source the condition was built from (`revisions`), turns, tokens, cost, exit code, and the skills and MCP servers the harness reported at start), `activation.json` (each skill file the agent opened, read from its tool calls), `transcript.jsonl`, `stderr.log` and `diff.patch` (the change against the pinned commit, untracked files included).
- **Synthetic repo**: `fixtures/tasks/synthetic-greet/repo.bundle` is built by `scripts/make-synthetic-repo.sh`, which fixes author and dates so the commit id never changes.
