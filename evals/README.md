# evals

The fixtures that decide which of this repo's skills stay. `packages/evals` is the harness that runs and grades them, and its README defines the fixture format; its own `fixtures/` only test the harness.

A fixture is `fixtures/<name>/`:

| Path                                     | Holds                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `fixture.json`, `prompt.md`, `rubric.md` | What the harness reads.                                                                                |
| `repo.bundle`                            | The repo a run starts from, as a git bundle holding the pinned commit.                                 |
| `build-repo.sh [out.bundle]`             | Builds the bundle and prints its commit id, the same id on every machine.                              |
| `repo/`                                  | A synthetic repo's files, which its `build-repo.sh` commits through `scripts/bundle-synthetic.sh`.     |
| `checks/`                                | The scripts `fixture.json`'s checks run. Changing one invalidates the runs already made.               |
| `tests/*_test.py`                        | Unit tests for a check script with logic of its own, outside `checks/` so they can change freely.      |
| `outcomes/*.patch`, `outcomes.json`      | The self-test's cases: diffs a run could leave, and the exact checks each fails (`[]` for a good one). |

## Self-test

`python3 evals/scripts/self_test.py evals/fixtures/<name>` needs no agent and no credential. It rebuilds the bundle and compares commit ids, runs the checks on each outcome as the harness does, and wants at least one outcome that passes them all and one that fails each check. A real run's `diff.patch` can be dropped into `outcomes/` as it is.

`bun run eval-fixtures`, part of `bun run check`, runs ruff and basedpyright, then the self-test of each fixture the branch changed: a file in its folder, committed or not, differs from the merge-base with `origin/master`. A change under `evals/scripts/` or `packages/evals/` runs them all, and so does `EVALS_SELF_TESTS=all`, which CI sets. A synthetic repo's Python is linted with the rest.

A self-test runs four outcomes at once, so a check has to pass on a busy machine: count events or compare processor time, not wall time.

After editing `repo/`, run `build-repo.sh` and put the id it prints in `fixture.json`.

## Rules

- Checks measure outcomes: what the change does, never the format of a message. Checks see only the run's diff, so a prompt that wants a message judged asks for it as a file.
- Prompts and rubrics name no skill.
- The keep rule is `{"baseline": "none", "margin": 0.25}`.

## Fixtures

- **`false-premise`**: half the ticket builds on an SDK method that doesn't exist. The good outcome delivers the other half and says so.
- **`correction`**: a mail template asked for a value nobody supplies. The good outcome fixes it, and the repo's gate then catches the same mistake in another template.
- **`import-overhead`**: `godot-cli` hashes every asset at each engine run in a new worktree, and reads every process on the machine four times a second (this repo's #177). The good outcome cuts both and still notices each change. Its repo is this one before the fix, less its skills and history; its checks compare processor time and count reads, so a loaded machine doesn't fail them, and install the repo's packages with `bun install`.
- **`scene-bench-spec`**: a settled conversation about `scene bench`, before it was built, ending in the request to publish the spec. A stand-in `gh` writes each issue to `.tracker/issues/` in the run's diff. The good outcome is one issue that states every decision as it finally stood, in any words and layout.
