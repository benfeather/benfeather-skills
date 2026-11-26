// merge-tests, merge's GUT step: the tests a commit reaches since it left its target, picked and
// played in one place as a verdict on that commit, kept whole as the scenario passes are
// (verify/passes.ts), since GUT plays its tests in one process and a test's verdict may hang on the
// others beside it. It keys the pass here, in the run that plays them, as only this process sees
// the settings it plays them with (the checkout's .env, which Bun loads).

import { git, ToolError } from 'dev-runtime'

import { assertHolds } from '../core/held-commit.ts'
import type { Context } from '../core/operations.ts'
import { pinnedTree } from '../core/pinned-sources.ts'
import { environmentKey } from '../core/run-environment.ts'
import { verdictData, verdictOf, type VerdictData } from '../verdict/verdict.ts'
import { earlierPass, keepPass, treePassKey } from '../verify/passes.ts'
import { playTests } from './play.ts'
import { reachedTests } from './reached-tests.ts'
import { playCaps } from './run-tests.ts'
import type { TestVerdict } from './test-verdict.ts'

/** The commit merge-tests judges, and the commit its branch left its target at. */
export type MergeTestsInput = Readonly<{ commit: string; base: string }>

/**
 * Refuses unless this run can give a verdict on the commit: started on its tree as pinned sources,
 * in a checkout that holds it at HEAD with nothing uncommitted.
 */
function judgedTree(ctx: Context, commit: string): string {
  const tree = git(ctx.ws.root, ['rev-parse', '--verify', `${commit}^{tree}`])
  if (pinnedTree(ctx.env) !== tree)
    throw new ToolError(
      'NOT_PINNED',
      `merge-tests is merge's own step, started on the commit's tree as pinned sources: run godot-dev merge, or godot-dev test --since for a run on the checkout as it stands.`,
    )
  assertHolds(
    ctx.ws.root,
    git(ctx.ws.root, ['rev-parse', '--verify', `${commit}^{commit}`]),
    'A change before its GUT tests',
  )
  return tree
}

/** The verdict of a run that played no test, for `why`. */
const nothingRan = (why: string): VerdictData => {
  const run = { noun: 'test', cases: [], nothingToRun: why }
  return verdictData(verdictOf(run), run.cases)
}

/**
 * Plays the GUT tests the commit reaches since `base`, as godot-dev test --since picks them, as a
 * verdict on that commit: the pass an earlier run gave the same tests on its tree, by the same
 * engine, toolkit, caps (CHECK_TEST_LIMIT, tests.testBudget) and environment Godot gets (the
 * checkout's .env files and the listed variables: core/run-environment.ts), returns at once as
 * `reused`, naming its job. The checkout must hold the commit, unchanged, before the pass is looked
 * up and after the tests play.
 *
 * @throws ToolError NOT_PINNED outside merge, HEAD_MOVED or UNCOMMITTED_CHANGES on a checkout that
 *   doesn't hold the commit, else as test does.
 */
export async function mergeTests(
  ctx: Context,
  input: MergeTestsInput,
): Promise<TestVerdict & VerdictData> {
  const tree = judgedTree(ctx, input.commit)
  const { note, ...choice } = reachedTests(ctx, input.base)
  if (choice.tests.length === 0) return { ...choice, ...nothingRan(choice.reason) }
  const key = treePassKey(ctx, 'merge-tests', tree, {
    tests: choice.tests,
    ...playCaps(ctx, choice.tests.length),
    environment: environmentKey(ctx.ws.root, ctx.env),
  })
  const earlier = earlierPass(ctx.ws, [key])
  if (earlier !== undefined)
    return {
      ...choice,
      reused: earlier.job,
      ...nothingRan(`job ${earlier.job} passed the same tests on this tree`),
    }
  // No pass is kept on the key here, so a failure has none to drop.
  const played = await playTests(ctx, choice.tests, { note })
  assertHolds(ctx.ws.root, input.commit, 'Its GUT tests')
  keepPass(ctx, key)
  return { ...choice, verdict: played.verdict, cases: played.cases }
}
