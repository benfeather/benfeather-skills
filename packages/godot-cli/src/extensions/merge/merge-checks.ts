// The checks a branch passes before merge pushes it, run in its worktree as verdicts on the commit
// it holds, each on that commit's tree alone: the gate, the GUT tests its diff reaches, then the
// scenarios it calls for. The worktree must still hold that commit, clean, after each.

import { git, ToolError } from 'dev-runtime'

import { assertHolds } from '../../core/held-commit.ts'
import { present } from '../../core/narrow.ts'
import type { Context } from '../../core/operations.ts'
import { pinnedSources } from '../../engine/pinned-project.ts'
import { testVerdictSchema, type TestVerdict } from '../../game-tests/test-verdict.ts'
import { verdictData, verdictOf, type Case, type VerdictData } from '../../verdict/verdict.ts'
import { childPass, runChild, type ChildCall, type ChildStep } from './merge-child.ts'
import { assertInputsCommitted } from './merge-inputs.ts'
import { mergeScenarios, type ScenarioChoice } from './merge-scenarios.ts'
import { succeeds, type MergeInput, type MergeReport } from './merge-target.ts'

/** The commit merge's checks judge: its worktree, its tree, and the target's tip it holds. */
export type Checked = Readonly<{ worktree: string; commit: string; tree: string; target: string }>

/** One check: the godot-dev run it starts, and how its failure reads. */
type Step<T> = Pick<ChildCall<T>, 'args' | 'log' | 'parse'> &
  Pick<ChildStep, 'what' | 'code' | 'state' | 'ownCode'>

/** A check whose exit is its verdict: merge reads nothing from its data. */
const exitOnly = (data: unknown) => ({ success: true as const, data })

/**
 * Runs one check (godot-dev with the step's args) in the worktree on the checked commit's tree.
 *
 * @returns The data of its pass, as the step parses it.
 * @throws ToolError as childPass does (merge-child.ts), nothing pushed.
 */
async function runStep<T>(
  ctx: Context,
  report: MergeReport,
  at: Checked,
  step: Step<T>,
): Promise<T> {
  const { args, log, parse, ...failure } = step
  const run = await runChild(ctx, { worktree: at.worktree, tree: at.tree, args, log, parse })
  return childPass(run, { branch: report.branch, worktree: at.worktree, ...failure })
}

/** Runs the gate (godot-dev verify) in the worktree, on the commit the branch holds. */
const runGate = (ctx: Context, report: MergeReport, at: Checked) =>
  runStep(ctx, report, at, {
    args: ['verify'],
    log: 'verify',
    parse: exitOnly,
    what: 'The gate',
    code: 'GATE_FAILED',
    state: 'gate-failed',
    ownCode: false,
  })

/**
 * Runs the GUT tests the commit reaches since it left the target, through merge-tests, which picks
 * them, plays them on the commit's tree and keys the pass: when an earlier run passed them on that
 * tree, by the same engine and caps, the verdict names its job.
 *
 * @throws ToolError with the run's own code, details and retryable (TESTS_FAILED for a failed test,
 *   state tests-failed), as childPass does.
 */
const runGutTests = (ctx: Context, report: MergeReport, at: Checked): Promise<TestVerdict> =>
  runStep(ctx, report, at, {
    args: ['merge-tests', '--commit', at.commit, '--base', at.target],
    log: 'gut',
    parse: (data) => testVerdictSchema.safeParse(data),
    what: 'Its GUT tests',
    code: 'TESTS_FAILED',
    state: 'tests-failed',
    ownCode: true,
  })

/**
 * Plays the scenarios the branch's diff calls for in the worktree (merge-scenarios.ts), when its
 * profile has a smoke suite: the one Godot check a branch passes before it lands.
 */
async function runScenarios(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
  at: Checked,
): Promise<ScenarioChoice | null> {
  const choice = mergeScenarios(ctx, at.worktree, at.target, {
    forced: input.smoke,
    sweeps: input.sweeps,
    suite: input.suite,
  })
  if (choice === null || choice.scenarios.length === 0) return choice
  // scenario run picks each one's render: checks headless, shots and sweeps as their recipes draw.
  await runStep(ctx, report, at, {
    args: ['scenario', 'run', ...choice.scenarios],
    log: 'smoke',
    parse: exitOnly,
    what: `Its scenarios (${choice.scenarios.join(', ')}; ${choice.reason})`,
    code: 'SMOKE_FAILED',
    state: 'smoke-failed',
    ownCode: false,
  })
  return choice
}

/**
 * Runs one check as a case of merge's checks, kept in `cases` when it passed having checked
 * something (`ran`: a choice of no tests or scenarios is no case). A check that failed on the
 * branch (not one that gave up on the machine, retryable) fails with its own error, its details
 * carrying the checks' verdict, the failed one last, so a job view of merge tallies them.
 */
async function judged<T>(
  cases: Case[],
  name: string,
  check: () => Promise<T>,
  ran: (value: T) => boolean = () => true,
): Promise<T> {
  try {
    const value = await check()
    if (ran(value)) cases.push({ name, ok: true })
    return value
  } catch (error) {
    if (!(error instanceof ToolError) || error.retryable) throw error
    const point = `${error.code}: ${error.message.split('\n')[0] ?? ''}`
    const run = { noun: 'check', cases: [...cases, { name, ok: false, failure: { point } }] }
    const own = error.details
    const details =
      typeof own === 'object' && own !== null && !Array.isArray(own) ? own : { details: own }
    throw new ToolError(
      error.code,
      error.message,
      { ...details, ...verdictData(verdictOf(run), run.cases) },
      { cause: error },
    )
  }
}

/**
 * Refuses unless the worktree still holds the checked commit, clean, after `step`, with the files
 * godot-dev reads there to run the checks (merge-inputs.ts) the commit's own.
 */
function assertHeld(at: Checked, step: string): void {
  assertHolds(at.worktree, at.commit, step)
  assertInputsCommitted(at.worktree, at.tree)
}

/**
 * Runs the checks on the commit the worktree holds: the gate (the commit hooks judged the staged
 * merge, and one may have amended its commit since; this judges the commit that came of it), the
 * GUT tests, then the scenarios, a pass on that tree reused. The sources a pinned project would
 * take (engine/pinned-project.ts) are refused first, before any pass is looked up.
 *
 * @returns The tests it ran and the scenarios it played, and why, with the checks' verdict: a case
 *   each check that ran (the gate always; the tests and the scenarios when the commit reaches
 *   any).
 * @throws ToolError as each check fails (merge-child.ts); as pinnedSources does before them;
 *   INPUT_NOT_COMMITTED (merge-inputs.ts), HEAD_MOVED or UNCOMMITTED_CHANGES when the worktree no
 *   longer holds the commit, clean, before or after one.
 */
export async function runChecks(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
  at: Checked,
): Promise<{ tests: TestVerdict; scenarios: ScenarioChoice | null } & VerdictData> {
  assertHeld(at, 'The merge')
  pinnedSources(at.worktree, at.tree)
  const cases: Case[] = []
  await judged(cases, 'gate', () => runGate(ctx, report, at))
  assertHeld(at, 'The gate')
  const tests = await judged(
    cases,
    'GUT tests',
    () => runGutTests(ctx, report, at),
    (choice) => choice.tests.length > 0,
  )
  assertHeld(at, 'Its GUT tests')
  const scenarios = await judged(
    cases,
    'scenarios',
    () => runScenarios(ctx, input, report, at),
    (choice) => (choice?.scenarios.length ?? 0) > 0,
  )
  assertHeld(at, 'Its scenarios')
  // The gate always runs, so the checks' verdict is never nothing ran, and a failed one threw.
  return { tests, scenarios, ...verdictData(verdictOf({ noun: 'check', cases }), cases) }
}

/**
 * The commit to push: the one the checks judged, while the branch still stands there and it holds
 * the target's tip they ran against. Checked before the push, so a branch that moved since is never
 * pushed.
 *
 * @throws ToolError UNCHECKED_HEAD when the branch has moved to another commit, TARGET_NOT_IN_HEAD
 *   when the checked commit lacks the target's tip; nothing pushed either way.
 */
export function assertLandsChecked(root: string, report: MergeReport): string {
  const { to: checked, target } = present(report.update, "the branch's update")
  const head = git(root, ['rev-parse', `refs/heads/${report.branch}`])
  if (head !== checked)
    throw new ToolError(
      'UNCHECKED_HEAD',
      `${report.branch} moved to ${head} after its gate, GUT tests and scenarios judged ${checked}, so its PR would land a commit no check passed; nothing pushed or merged. Run merge ${report.branch} again: it checks the branch as it now stands.`,
      { state: 'unchecked-head', commit: head, checked },
    )
  if (!succeeds(root, ['merge-base', '--is-ancestor', target, checked]))
    throw new ToolError(
      'TARGET_NOT_IN_HEAD',
      `${report.branch}'s checked commit ${checked} doesn't hold ${target}, the target's tip its checks ran against, so they didn't judge what its PR would land; nothing pushed or merged. Run merge ${report.branch} again.`,
      { state: 'unchecked-head', commit: checked, target },
    )
  return checked
}
