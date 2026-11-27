import { relative } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { describedFiles } from '../checks/checks.ts'
import { define, z } from '../core/operations.ts'
import { requireEngineSetup } from './engine.ts'
import type { GateInput } from './gate-input.ts'
import { gateSteps } from './gate-steps.ts'
import { gateReuse, gateText, reusedPass } from './reuse.ts'
import { stepRunner } from './steps.ts'

/**
 * The options with each file named by its absolute path in the checkout named from its root
 * instead, so the name holds in the staged tree too.
 */
const inTree = (ws: Workspace, input: GateInput): GateInput => ({
  ...input,
  files: input.files.map((path) =>
    path.startsWith(`${ws.root}/`) ? relative(ws.root, path) : path,
  ),
})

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
          "As the commit hook does: judge the staged tree: a checkout of what the commit records (the hook's index, GIT_INDEX_FILE, so a partial commit's), built under .tmp/godot-dev/staged-tree/ and removed after, apart from the working tree, which it never writes, so unstaged edits, untracked and ignored files are no part of it and an edit saved during the run stays; LFS files come out smudged, initialised submodules at the commits their gitlinks pin (others as empty folders), the import cache (.godot/) is seeded from the checkout's, though every file in the tree is newly written, so a commit that runs a Godot step pays for Godot rehashing the whole tree (most of the gate's time in a large asset project; #341 tracks a faster safe method), and node_modules is a private copy of the checkout's packages; the result names the checkout's paths; a failure to build it is GIT_FAILED with git's words and the fix, and a project in a subfolder of its repository is refused (PROJECT_IN_SUBFOLDER); format-check and lint only the staged files (on a merge commit, while MERGE_HEAD exists or under the pre-merge-commit hook, also the files that differ from the merged-in commit, which have not met its format and lint rules, or every file when the merge changes godot-dev.json, a gdlintrc or a flake), run the project's steps whose globs match those files, skip the toolkit checks unless a staged file is the toolkit's (tools/, package.json and its configs), check the doc budgets only when a budgeted doc or godot-dev.json is staged, and skip the steps that run Godot when the staged change reaches nothing, as test --changed judges a change (files Godot loads none of: a hidden directory such as .scratch/, a .gdignore'd folder, package.json, Markdown; not tests/), though a merge being committed is judged by its staged files alone. False checks every file and runs every step unless noGodot.",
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
  handler: async (ctx, input) => {
    const options = inTree(ctx.snapshot?.source ?? ctx.ws, input)
    const reuse = gateReuse(ctx, options, ctx.snapshot)
    if (reuse.earlier) return reusedPass(reuse.earlier)
    requireEngineSetup(ctx, options)
    const { results, step, together, judge } = stepRunner(ctx)
    await gateSteps(ctx, { step, together }, options)
    const result = { ...judge('VERIFY_FAILED'), steps: results }
    reuse.keep()
    return result
  },
  text: gateText,
})
