import { describedFiles, projectScripts, selectFiles } from '../checks/checks.ts'
import { define, z } from '../core/operations.ts'
import { formatPaths } from '../format/format.ts'
import { runScenarios } from '../scenario/scenarios.ts'
import { engineSteps, requireEngineSetup } from './engine.ts'
import { pickedSteps, projectSteps } from './project-steps.ts'
import { gateReuse, gateText, outsideProjectPass, reusedPass } from './reuse.ts'
import { gateToolChecks, sourceSteps } from './source.ts'
import { checkedFiles, onStagedTree, skipsEngine } from './staged.ts'
import { stepRunner, type StepRunner } from './steps.ts'

define({
  name: 'verify',
  description:
    "Run the gate, the fast static checks: format, then two branches at once: lint and options, the toolkit checks (check tools without its fixes; its Vitest tests keep to the cores the Godot slot pool leaves, --maxWorkers, or take every core under noGodot), names, profile (a godot-dev.json key unknown to this toolkit fails here, where other operations only warn on stderr and ignore it, so a typo stops a commit), links, assets and the doc budgets (check docs), then the steps the project's extensions add (defineVerifyStep; under staged or named files, only those whose globs match one); beside them the class cache (with an editor open, a rescan when its cache lacks a class_name or lists a moved one, as after a resolved merge conflict, and a restart when it still lists only deleted ones, which a rescan never drops; the engine steps are skipped if it stays stale), import, types and bare load. It plays no Godot test or scenario: run those on demand (test, scenario run) for the feature you change, and merge plays the smoke suite before a branch lands. The report lists the steps in that order, each with its seconds, then the verdict's line (each step a case); a failure in either branch fails the gate, its message the verdict's line then each failed step with its error, and a step whose result carries a failed verdict fails like one that threw. A step that ran nothing for a reason it gives (a selection by change that reached nothing) passes, its line saying so. The pre-commit and pre-merge-commit hooks run it; run it yourself before handing work off. A pass is kept against the git tree it judged (the index under staged, else every tracked and untracked file git does not ignore), the Godot binary (its real path, size and time), the toolkit when the tree lacks it, and the options that pick its steps (files, changed with HEAD, noGodot, staged, scenarios, and the project's steps by name and globs): a verify on a key that passed, while that job is kept, returns at once naming the job (data.reused), its verdict nothing ran on that pass, and a pass of every step (no files, changed, noGodot or staged) also covers any narrower verify that plays no scenarios, such as the commit hook's on the same tree; fresh runs every step. Explicit files skip the toolkit checks unless one is the toolkit's. A failed subprocess gives its command cut to its first and last arguments. Unless it runs no Godot step, it refuses with SETUP_REQUIRED a checkout whose LFS files are still pointers or that has no import cache (.godot/), as a new worktree has before godot-dev setup.",
  schema: z
    .object({
      ...describedFiles,
      noGodot: z
        .boolean()
        .default(false)
        .describe('Skip the steps that run Godot (import onwards); false runs them all.'),
      staged: z
        .boolean()
        .default(false)
        .describe(
          "As the commit hook does: judge the staged tree, setting unstaged changes to tracked files aside in a patch under .tmp/godot-dev/unstaged/ and untracked files git doesn't ignore under .tmp/godot-dev/untracked/ (an untracked .gitignore stays, so what it ignores stays ignored) for the run and putting them back after (what a killed gate left stops the next until put back); format-check and lint only the staged files (on a merge commit, while MERGE_HEAD exists or under the pre-merge-commit hook, also the files that differ from the merged-in commit, which have not met its format and lint rules, or every file when the merge changes godot-dev.json, a gdlintrc or a flake), run the project's steps whose globs match those files, skip the toolkit checks unless a staged file is the toolkit's (tools/, package.json and its configs), check the doc budgets only when a budgeted doc or godot-dev.json is staged, and skip the steps that run Godot when the staged change reaches nothing, as test --changed judges a change (files Godot loads none of: a hidden directory such as .scratch/, a .gdignore'd folder, package.json, Markdown; not tests/), though a merge being committed is judged by its staged files alone. False checks every file and runs every step unless noGodot. For a project in a subfolder of its repository, a commit staging nothing in the project's folder, and concluding no merge, passes at once: no step and no job, and nothing a judged commit waits for or needs (the checkout lease, room on the disk and in memory, the dev shell, the project's extensions).",
        ),
      scenarios: z
        .array(z.string())
        .default([])
        .describe(
          'Scenario names or suites to play after the other steps, such as smoke; empty plays none, as the hook does.',
        ),
      fresh: z
        .boolean()
        .default(false)
        .describe(
          'Run every step even on a tree that already passed; false returns the earlier pass instead.',
        ),
      wait: z.coerce
        .number()
        .nonnegative()
        .default(600)
        .describe(
          'Seconds to wait for the checkout lease while another job (a scenario, another gate) holds it, and each engine launch for its slots, naming their holders, before failing with RESOURCE_BUSY; the commit hook waits so. Default 600. Under job start it waits its turn in line however long.',
        ),
    })
    .strict(),
  positional: ['files'],
  job: true,
  needs: { disk: true, memory: true },
  exclusive: true,
  // The commit hook runs the gate: wait for a scenario or another gate rather than fail the commit.
  leaseWaitMs: (input) => input.wait * 1000,
  dev: true,
  // A commit outside the project has nothing here to judge, so nothing a judged one needs (room, a
  // job, the checkout lease, the dev shell, the project's extensions) is asked of it.
  shortcut: (ws, input) => (input.staged ? outsideProjectPass(ws) : undefined),
  handler: async (ctx, input) => {
    const reuse = gateReuse(ctx, input)
    if (reuse.earlier) return reusedPass(reuse.earlier)
    requireEngineSetup(ctx, input)
    const { results, step, together, judge } = stepRunner(ctx)
    const steps = async () => {
      const noGodot = skipsEngine(ctx.ws, input)
      const gd = projectScripts(selectFiles(ctx.ws, input))
      const checked = checkedFiles(ctx.ws, input)
      await step('format', () => formatPaths(ctx, checked, true))
      // Lint, the toolkit's checks, the policies and the project's steps read files Godot never
      // writes, so they run while Godot imports, type-checks and loads; the report lists them first.
      await together([
        (branch) =>
          sourceSteps(ctx, branch, {
            gd: projectScripts(checked),
            checks: gateToolChecks(ctx, input, noGodot),
            staged: input.staged,
          }),
        (branch) => projectSteps(ctx, branch, pickedSteps(ctx.ws, input)),
        ...(noGodot ? [] : [(branch: StepRunner) => engineSteps(ctx, branch, gd)]),
      ])
      if (input.scenarios.length > 0)
        await step('scenarios', () =>
          runScenarios(ctx, {
            names: input.scenarios,
            godotArgs: [],
            forward: [],
            repeat: 1,
            port: 0,
            plan: false,
            wait: 0,
            fresh: input.fresh,
            overwrite: false,
          }),
        )
    }
    // The commit hook judges the commit: what is staged, not the unstaged edits or untracked files beside it.
    await (input.staged ? onStagedTree(ctx.ws, steps) : steps())
    const verdict = judge('VERIFY_FAILED')
    reuse.keep()
    return { ...verdict, steps: results }
  },
  text: gateText,
})
