// The checks a branch passes before it lands, run in its worktree as verdicts on the commit it
// holds, each on that commit's tree alone: the gate, the GUT tests its diff reaches, then the
// scenarios it calls for. The worktree must still hold that commit, clean, after each.

import { z } from 'zod'

import type { Context } from '../../core/operations.ts'
import { pinnedSources } from '../../engine/pinned-project.ts'
import { testVerdictSchema, type TestVerdict } from '../../game-tests/test-verdict.ts'
import { childPass, runChild, type ChildCall, type ChildStep } from './merge-child.ts'
import { assertHeld } from './merge-inputs.ts'
import { checksJudge, type ChecksJudge } from './merge-judge.ts'
import { mergeScenarios, type ScenarioChoice } from './merge-scenarios.ts'
import type { MergeInput, MergeReport } from './merge-target.ts'

/** The commit the checks judge: its worktree, its tree, and the target's tip it holds. */
export type Checked = Readonly<{
  worktree: string
  commit: string
  tree: string
  target: string
  /** Keeps a job that gave a check's pass, in the worktree's store, as it runs; once each. */
  keep: (jobId: string) => void
}>

/** One check: the godot-cli run it starts, and how its failure reads. */
type Step<T> = Pick<ChildCall<T>, 'args' | 'log' | 'parse'> &
  Pick<ChildStep, 'what' | 'code' | 'state' | 'ownCode'>

/**
 * A check whose exit is its verdict: merge reads nothing from its data.
 * @param data - The data.
 * @returns A check whose exit is its verdict.
 */
const exitOnly = (data: unknown) => ({ success: true as const, data })

/**
 * Where a pass names the earlier jobs it reused: verify's reused.job, merge-tests' reused, a run's
 * each.
 */
const reusedSchema = z.object({
  reused: z.union([z.string(), z.object({ job: z.string() })]).optional(),
  runs: z.array(z.object({ reused: z.string().optional() })).optional(),
})

/**
 * The earlier jobs a pass's data names as the ones that gave its verdict.
 * @param data - The data.
 * @returns The earlier jobs a pass's data names as the ones that gave its verdict.
 */
function reusedJobs(data: unknown): string[] {
  const parsed = reusedSchema.safeParse(data)
  if (!parsed.success) return []
  const { reused, runs = [] } = parsed.data
  const own = typeof reused === 'string' ? reused : reused?.job
  return [own, ...runs.map((run) => run.reused)].filter((job) => job !== undefined)
}

/**
 * Runs one check (godot-cli with the step's args) in the worktree on the checked commit's tree, and
 * keeps the jobs that gave its verdict: its own, and each earlier one whose pass it reused.
 *
 * @param ctx - The operation's context.
 * @param report - The report.
 * @param at - Where it is.
 * @param step - The step.
 * @returns The data of its pass, as the step parses it.
 * @throws ToolError as childPass does (merge-child.ts).
 */
async function runStep<T>(
  ctx: Context,
  report: MergeReport,
  at: Checked,
  step: Step<T>,
): Promise<T> {
  const { args, log, parse, ...failure } = step
  const run = await runChild(ctx, { worktree: at.worktree, tree: at.tree, args, log, parse })
  const { data, jobId } = childPass(run, {
    branch: report.branch,
    worktree: at.worktree,
    ...failure,
  })
  if (jobId !== null) at.keep(jobId)
  for (const earlier of reusedJobs(data)) at.keep(earlier)
  return data
}

/**
 * Runs the gate (godot-cli verify) in the worktree, on the commit the branch holds.
 * @param ctx - The operation's context.
 * @param report - The report.
 * @param at - Where it is.
 * @returns The test verdict.
 */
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
 * @param ctx - The operation's context.
 * @param report - The report.
 * @param at - Where it is.
 * @returns The test verdict.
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
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param report - The report.
 * @param at - Where it is.
 * @returns The scenario choice, or none.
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
 * Runs the checks on the commit the worktree holds: the gate (the commit hooks judged the staged
 * merge, and one may have amended its commit since; this judges the commit that came of it), the
 * GUT tests, then the scenarios, a pass on that tree reused. The sources a pinned project would
 * take (engine/pinned-project.ts) are refused first, before any pass is looked up.
 *
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param report - The report.
 * @param at - Where it is.
 * @returns The tests it ran and the scenarios it played, and why, with the checks' verdict: a case
 *   each check that ran (the gate always; the tests and the scenarios when the commit reaches any);
 *   each passed check's job goes to `at.keep`.
 * @throws ToolError as each check fails (merge-child.ts); as pinnedSources does before them;
 *   INPUT_NOT_COMMITTED (merge-inputs.ts), HEAD_MOVED or UNCOMMITTED_CHANGES when the worktree no
 *   longer holds the commit, clean, before or after one.
 */
export async function runChecks(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
  at: Checked,
): Promise<
  { tests: TestVerdict; scenarios: ScenarioChoice | null } & ReturnType<ChecksJudge['verdict']>
> {
  assertHeld(at, 'The merge')
  pinnedSources(at.worktree, at.tree)
  const { judged, verdict } = checksJudge()
  await judged('gate', () => runGate(ctx, report, at))
  assertHeld(at, 'The gate')
  const tests = await judged(
    'GUT tests',
    () => runGutTests(ctx, report, at),
    (choice) => choice.tests.length > 0,
  )
  assertHeld(at, 'Its GUT tests')
  const scenarios = await judged(
    'scenarios',
    () => runScenarios(ctx, input, report, at),
    (choice) => (choice?.scenarios.length ?? 0) > 0,
  )
  assertHeld(at, 'Its scenarios')
  // The gate always runs, so the checks' verdict is never nothing ran, and a failed one threw.
  return { tests, scenarios, ...verdict() }
}
