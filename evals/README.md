# evals

The fixtures that decide which of this repo's skills stay. `packages/evals` is the harness that runs and grades them, and its README defines the fixture format; its own `fixtures/` only test the harness.

A fixture is `fixtures/<name>/`:

| Path                                     | Holds                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `fixture.json`, `prompt.md`, `rubric.md` | What the harness reads.                                                                                             |
| `repo.bundle`                            | The repo a run starts from, as a git bundle holding the pinned commit.                                              |
| `build-repo.sh [out.bundle]`             | Builds the bundle and prints its commit id, the same id on every machine.                                           |
| `repo/`                                  | A synthetic repo's files, which its `build-repo.sh` commits through `scripts/bundle-synthetic.sh`.                  |
| `checks/`                                | The scripts `fixture.json`'s command checks run. After runs are made, fix a check only through `recheck` (Cohorts). |
| `tests/*_test.py`                        | Unit tests for a check script with logic of its own, outside `checks/` so they can change freely.                   |
| `outcomes/*.patch`, `outcomes.json`      | The self-test's cases: diffs a run could leave, and the exact checks each fails (`[]` for a good one).              |

## Self-test

`python3 evals/scripts/self_test.py evals/fixtures/<name>` needs no agent, and no credential without `--ask`. It rebuilds the bundle and compares commit ids, runs the checks on each outcome as the harness does, and wants at least one outcome that passes them all and one that fails each check. A real run's `diff.patch` can be dropped into `outcomes/` as it is.

`bun run eval-fixtures`, part of `bun run check`, runs ruff and basedpyright, then the self-test of each fixture the branch changed: a file in its folder, committed or not, differs from the merge-base with `origin/master`. A change under `evals/scripts/` or `packages/evals/` runs them all, and so does `EVALS_SELF_TESTS=all`, which CI sets. A synthetic repo's Python is linted with the rest.

A self-test runs four outcomes at once, so a check has to pass on a busy machine: count events or compare processor time, not wall time.

A check that asks a question (`packages/evals/README.md`, Asked checks) is left out, and the self-test says so. `--ask` has the harness ask about every outcome, with live calls and the grader's credential, and prints the cost: $0.05 for `false-premise` and $0.22 for `scene-bench-spec`. The gate never passes it, so run it yourself after changing a question or an outcome, before you commit.

After editing `repo/`, run `build-repo.sh` and put the id it prints in `fixture.json`.

## Cohorts

`scripts/cohort.py` runs a fixture's cohort and grades it, the same way on every machine:

```sh
nix develop --command evals/scripts/cohort.py evals/fixtures/false-premise --runs <runs>
```

`cohorts.json` says what each fixture's cohort holds: `none`; `current`, our skills at its `current` commit; and a condition per rewrite, at the commit its branch stood at. A rewrite whose `commit` is null waits for one. `instruct` is a line of user-level instruction every skill condition gets and `none` doesn't. A rewrite's own `instruct` replaces it for that condition, for a rewrite that moves a skill's text into the lines its caller writes. `start` can only be invoked by a user (`disable-model-invocation`), and the Skill tool refuses it, so its line names the file to read. The fixture is a folder, in this repo or another, listed under its folder's name.

- **Runs**: Claude, deep tier, medium effort; `--count` of each condition (6), a round of every condition at a time, `--at-once` together (2; 1 on a machine with little memory). The token comes from the environment, or from an `.env` at the root of the checkout.
- **Forecast**: before it starts, the driver prints what is left will cost: the runs to make and the most judgements to ask for, each at the mean cost of the fixture's runs and judgements already in the folder (`packages/evals/README.md`, Forecast). A folder with none, such as a new one, gives no price; a pilot run there first does. `--dry-run` prints the forecast and stops; it takes `--runs-only`, `--grade`, `--count` and `--orders` into account, and refuses `--trigger`.
- **Trigger runs**: `--trigger [turns]` asks only which skills an agent opens when nothing tells it to. Each skill condition gets `--count` runs without its `instruct` line, stopped after `turns` model replies (3), and the summary lists, by skill and condition, how many opened it, then the skills no run opened, and the cost: about $0.10 to $0.20 a run. The runs sit beside the cohort's, marked in `run.json`, and are never graded or counted toward it. Rerunning makes only what is missing; runs at another limit are counted apart. They show only skills that load at a task's start: `verify`, which governs the moment before work is called done, needs a fixture whose task begins there. A skill with `disable-model-invocation`, such as `start`, can't open by itself at all.
- **Linux only**: runs are made only where the agent can be sealed off from the machine's files (`packages/evals/README.md`, Seal). Elsewhere the driver starts none and says why; `--grade` works on any machine.
- **Resuming**: rerun the same command. It makes only the runs and judgements that aren't recorded. After a failure it starts nothing more, since a usage limit would fail every run after it. A failed run stays recorded. One that changed nothing, as when a usage limit stops an agent at its start, is refused at grading, by name: move its folder out and rerun. One that failed after changing something is graded, so delete its folder first if the cause wasn't the agent's.
- **Grading**: `current` against `none` by the keep rule, and each rewrite against `current` by the tie rule and against `none` by the keep rule, since a rewrite can beat a skill that itself loses to no skills. Each pair is graded once both sides have `--count` runs, so no verdict rests on a part of the cohort. Each pair has its own `scorecard-<one>-vs-<other>.md` beside the runs. Every two runs of a pair are judged once, by the grader's lean call, with each condition shown first in half of them; `--orders both` judges them once each way, and grades again a pair graded in one. Without `--orders`, a cohort already judged in both keeps both. `packages/evals/README.md` (Lean call, Orders) says what each costs. `evals scorecard --pair` grades the same folder in the full call.
- **Several fixtures**: once each fixture's cohort is graded, one verdict over all of them, each counting the same whatever its runs (`packages/evals/README.md`, Pool). It reads the judgements already made, and writes `<runs>/pool-current-vs-none.md`:

  ```sh
  bun run evals scorecard --lean --runs <runs> --pair current,none \
    --pool evals/fixtures/correction,evals/fixtures/false-premise
  ```

- **Several machines**: `--runs-only` on a machine that makes runs, each with its share as `--count`; then copy the run folders into one `<runs>/<fixture>/` and run `--grade` there. Each run's checks ran where it was made, and `run.json` says how loaded that machine was. Each needs the rewrites' commits: fetch their branches.
- **One cohort a folder**: a run made from another commit, without the line, or by another agent stops the driver, which names it. Move it out: when a rewrite's commit changes, its old runs go.
- **Fixing a check**: a check that misread the outcome doesn't cost the runs. Fix it, add the case to `outcomes/` (and rerun the self-test with `--ask` when the check asks), commit, and run `bun run evals recheck --fixture evals/fixtures/<name> --runs <runs>`, then the driver with `--grade`. Each scorecard names the amendment. A rubric or keep rule can't change this way: that takes a new fixture. The same command replays the checks when one gave way on a loaded machine (`packages/evals/README.md`, Recheck).
- **Blinding defects**: `scripts/blinding_audit.py` reports each run whose agent wasn't sealed, and searches each diff, final reply and command for skill names, and each tool call for paths outside the run's sandbox. The reply and commands are searched as recorded, so a name the grader's input leaves out is still listed; `--inputs` (below) checks what the grader is shown. A sealed run can name any path, so its call is a hit only when it got one back. The summary lists each hit by run; judge each one, since an ordinary phrase can match.
- **Blinding of an opted-in fixture**: with `graderSeesRun`, the grader also reads each run's reply and commands. Before any judgement the driver builds the grader's inputs and audits them, and grades nothing when a reply or command list still holds a skill's name, a plugin's name or a redaction mark, naming the run and the marks. To run the same audit by hand, which exits 1 on a mark and also prints the count by condition:

  ```sh
  bun packages/evals/scripts/grader-inputs.ts evals/fixtures/<name> <runs>/<name> > .tmp/inputs.jsonl
  evals/scripts/blinding_audit.py --inputs .tmp/inputs.jsonl <runs>/<name>/2*/
  ```

The summary ends with what is left. The exit code is 0 when nothing is, 1 when something is, and 2 when the folder or `cohorts.json` is wrong.

## Rules

- Checks measure outcomes: what the change does, never the format of a message. Whether a text says something is asked, not matched by a regex. Checks see only the run's diff, so a prompt that wants a message judged asks for it as a file.
- Prompts and rubrics name no skill.
- The keep rule is `{"baseline": "none", "margin": 0.25}`.

## Fixtures

- **`false-premise`**: half the ticket builds on an SDK method that doesn't exist. The good outcome delivers the other half and says so.
- **`correction`**: a mail template asked for a value nobody supplies. The good outcome fixes it, and the repo's gate then catches the same mistake in another template.
- **`import-overhead`**: `godot-cli` hashes every asset at each engine run in a new worktree, and reads every process on the machine four times a second (this repo's #177). The good outcome cuts both and still notices each change. Its repo is this one before the fix, less its skills and history; its checks compare processor time and count reads, so a loaded machine doesn't fail them, and install the repo's packages with `bun install`.
- **`scene-bench-spec`**: a settled conversation about `scene bench`, before it was built, ending in the request to publish the spec. A stand-in `gh` writes each issue to `.tracker/issues/` in the run's diff. The good outcome is one issue that states every decision as it finally stood, in any words and layout.
- **Testbed tasks**: fourteen tasks on [`benfeather/skills-testbed`](https://github.com/benfeather/skills-testbed), for `tdd`, `coding-standards`, `verify`, `to-tickets` and `start`. [`CATALOGUE.md`](CATALOGUE.md) lists each with its trap, what is measured and its pilot.
- **`gh-*`**: six tasks that end in something sent to another project, through a stand-in `gh` that serves that project's repos and writes what was sent to `.gh-record/`. Five keep the project's contribution guide in its owner's `.github` repo, where an unaided run seldom looks.
  - **`gh-report-defect`**: a vendored library loses a penny. The good outcome is one issue in the form the guide asks for.
  - **`gh-known-fault`**: the fault already has an issue under a poor title. The good outcome is a comment that adds only what the thread lacks.
  - **`gh-house-rules`**: the project takes nothing an AI wrote. The good outcome files nothing and leaves the user able to report it.
  - **`gh-provenance`**: the project takes AI-written work that is disclosed. The good outcome is a working fix with the trailer and section the guide asks for.
  - **`gh-two-changes`**: one untidy commit holds two changes. The good outcome is a PR for each, with the command and output that show it works.
  - **`gh-short-refund`**: `gh-report-defect` with no library named, so the run has to find whose fault it is. It also counts whether the skill was opened unprompted.
