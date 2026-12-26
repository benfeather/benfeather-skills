import { pairInputs } from './cohort-pairs.ts'
import type { GradingContext } from './grade-cohort.ts'
import { labelsOf } from './grade-fixture.ts'
import { graderLabel, judgePairs } from './judge-pairs.ts'
import { judgementCosts, type JudgementLog } from './judgement-log.ts'
import type { Fixture } from './load-fixture.ts'
import { roundRobin } from './pair-order.ts'
import type { StoredRun } from './read-runs.ts'
import type { PairOutcome } from './run-variance.ts'
import { A_POINTS, type Judgement } from './scorecard.ts'

/** What judging a pilot's runs against each other gave. */
export interface PilotJudging {
  /** The grader's harness and model, or null when the runs aren't judged. */
  readonly grader: string | null
  /** One per pair of the runs not left out. */
  readonly outcomes: readonly PairOutcome[]
  /** Whether every outcome is a tie, which says nothing about how far a cohort's verdicts would vary. */
  readonly allTied: boolean
  /** The runs left out, by id, so that every pair of the others has a verdict. */
  readonly leftOut: readonly string[]
  /** Why the grader was stopped, or null when it wasn't. */
  readonly stopped: string | null
  /** What each asking cost in dollars, or null where the grader's CLI reported nothing. */
  readonly costs: readonly (number | null)[]
}

/** The judging of a pilot whose runs aren't judged. */
export const UNJUDGED: PilotJudging = {
  grader: null,
  outcomes: [],
  allTied: false,
  leftOut: [],
  stopped: null,
  costs: [],
}

/**
 * Picks runs to leave out until no pair without a verdict is left, the run in most of them first.
 *
 * @param unread - The pairs without a verdict.
 * @returns The runs' ids.
 */
function runsToLeaveOut(unread: readonly Pick<Judgement, 'a' | 'b'>[]): string[] {
  const byRun = Map.groupBy(
    unread.flatMap(({ a, b }) => [a, b]),
    (run) => run,
  )
  const [worst] = [...byRun].toSorted(([, one], [, other]) => other.length - one.length)
  if (worst === undefined) return []
  const [run] = worst
  return [run, ...runsToLeaveOut(unread.filter(({ a, b }) => a !== run && b !== run))]
}

/**
 * Judges a pilot's runs against each other, every pair once, blinded as a cohort's pairs are.
 * Verdicts go to the fixture's judgement log, so a rerun asks only for what is missing.
 *
 * @param fixture - The fixture.
 * @param runs - The runs, all of one harness.
 * @param judging - The judgement log, and the grading context, whose grader for the runs' harness judges.
 * @returns The outcomes, and what they cost.
 */
export async function judgeRoundRobin(
  fixture: Fixture,
  runs: readonly [StoredRun, ...StoredRun[]],
  judging: { readonly log: JudgementLog; readonly context: Omit<GradingContext, 'orders'> },
): Promise<PilotJudging> {
  const { log, context } = judging
  const grader = context.graderFor(runs[0].record.harness)
  const label = graderLabel(grader)
  const stops = new Map<string, string>()
  const pairs = await pairInputs(runs, { fixture, labels: labelsOf(runs) }, roundRobin)
  const judgements = await judgePairs(pairs, { grader, log, stops, context })
  const leftOut = runsToLeaveOut(judgements.filter(({ better }) => better === null))
  const outcomes = judgements.flatMap(({ a, b, better }) =>
    better === null || leftOut.includes(a) || leftOut.includes(b)
      ? []
      : [{ a, b, points: A_POINTS[better] }],
  )
  return {
    grader: label,
    outcomes,
    allTied: outcomes.length > 0 && outcomes.every(({ points }) => points === A_POINTS.tie),
    leftOut,
    stopped: stops.get(label) ?? null,
    costs: await judgementCosts(log.file, label, pairs),
  }
}
