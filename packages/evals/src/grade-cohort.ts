import { type Checking, checkOnce } from './check-run.ts'
import type { Cohort } from './cohort.ts'
import { compareCounts } from './compare-counts.ts'
import type { Harness } from './harness.ts'
import { inSequence } from './in-sequence.ts'
import { graderLabel, judgePairs, type PairJudging } from './judge-pairs.ts'
import { type AskedOrders, type PairChoice, pairsToJudge } from './pairs-to-judge.ts'
import type { StoredRun } from './read-runs.ts'
import { keepVerdicts, summarise, tieVerdict } from './scorecard.ts'
import { whysOf } from './why.ts'

/**
 * What grading reaches outside itself: what checks reach, who grades each harness's runs, and in
 * how many orders.
 */
export type GradingContext = Checking['context'] & {
  /** The grader for a harness's runs: its harness, whose standard tier is the model it judges on. */
  readonly graderFor: (harness: string) => Harness
  readonly orders: AskedOrders
}

/** A cohort's runs: all of one harness, model and effort, and at least one. */
export type CohortRuns = readonly [StoredRun, ...StoredRun[]]

/**
 * What grading a cohort needs besides its runs. The log and the stopped graders are the
 * fixture's, shared by its cohorts.
 */
export interface CohortGrading extends Pick<PairJudging, 'stops'>, Omit<PairChoice, 'grader'> {
  /** The registration of the fixture as it stands, which `fixture` may narrow to a pair. */
  readonly registration: string
  readonly context: GradingContext
}

/**
 * Grades one cohort: reads what the fixture's checks and counts found on each run, then has the grader for
 * the cohort's harness judge every cross-condition pair of runs, blinded, in the context's
 * orders. A stopped grader's pairs are skipped. The same grader then sums up why each settled pair's
 * preferred side was preferred.
 *
 * @param runs - The cohort's runs.
 * @param grading - The fixture, labels and context.
 * @returns The cohort's part of the scorecard.
 * @throws EvalsError when a run's checks haven't run and can't.
 */
export async function gradeCohort(runs: CohortRuns, grading: CohortGrading): Promise<Cohort> {
  const { fixture, labels, registration, log, stops, context } = grading
  const { harness, model, effort } = runs[0].record
  const grader = context.graderFor(harness)
  const passes = await inSequence(runs, async (run) => ({
    run,
    pass: await checkOnce(fixture, run, { registration, context }),
  }))
  const { orders, pairs } = await pairsToJudge(
    runs,
    { fixture, labels, log, grader: graderLabel(grader) },
    context.orders,
  )
  const judging = { grader, log, stops, context }
  const judgements = await judgePairs(pairs, judging)
  const conditions = summarise(
    passes.map(({ run, pass }) => ({ run, checks: pass.results })),
    judgements,
  )
  const verdicts = keepVerdicts(conditions, fixture.keep)
  const tie = tieVerdict(conditions, fixture.keep)
  const conditionOf = new Map(runs.map(({ id, record }) => [id, record.condition]))
  const counted = passes.map(({ run, pass }) => ({
    condition: run.record.condition,
    counts: pass.counts,
  }))
  return {
    harness,
    model,
    effort,
    grader: graderLabel(grader),
    orders,
    stopped: stops.get(graderLabel(grader)) ?? null,
    conditions,
    verdicts,
    tie,
    why: await whysOf({ verdicts, tie, judgements }, conditionOf, judging),
    judgements,
    ...(fixture.counts.length > 0
      ? { counts: compareCounts(fixture.counts, counted, fixture.keep.baseline) }
      : {}),
  }
}
