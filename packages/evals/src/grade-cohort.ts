import { checkOnce } from './check-run.ts'
import { crossPairInputs } from './cohort-pairs.ts'
import type { Harness } from './harness.ts'
import { inSequence } from './in-sequence.ts'
import type { JudgeContext } from './judge.ts'
import { graderLabel, judgePairs, type PairJudging } from './judge-pairs.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import { type Cohort, keepVerdicts, summarise, tieVerdict } from './scorecard.ts'
import { whysOf } from './why.ts'

/**
 * What grading reaches outside itself: an agent's context, how long a grader may run, and who
 * grades each harness's runs.
 */
export interface GradingContext extends JudgeContext {
  /** The grader for a harness's runs: its harness, whose standard tier is the model it judges on. */
  readonly graderFor: (harness: string) => Harness
}

/** A cohort's runs: all of one harness, model and effort, and at least one. */
export type CohortRuns = readonly [StoredRun, ...StoredRun[]]

/**
 * What grading a cohort needs besides its runs. The log and the stopped graders are the
 * fixture's, shared by its cohorts.
 */
export interface CohortGrading extends Pick<PairJudging, 'log' | 'stops'> {
  readonly fixture: Fixture
  /** Each run's folder name, harness, model and skills, for the grader's input to leave out. */
  readonly labels: readonly string[]
  /** The registration of the fixture as it stands, which `fixture` may narrow to a pair. */
  readonly registration: string
  readonly context: GradingContext
}

/**
 * Grades one cohort: reads what the fixture's checks found on each run, then has the grader for
 * the cohort's harness judge every cross-condition pair of runs, blinded, in both orders. A
 * stopped grader's pairs are skipped. The same grader then sums up why each settled pair's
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
  const checked = await inSequence(runs, async (run) => ({
    run,
    checks: await checkOnce(fixture, run, { registration, context }),
  }))
  const pairs = await crossPairInputs(runs, fixture, labels)
  const judging = { grader, log, stops, context }
  const judgements = await judgePairs(pairs, judging)
  const conditions = summarise(checked, judgements)
  const verdicts = keepVerdicts(conditions, fixture.keep)
  const tie = tieVerdict(conditions, fixture.keep)
  const conditionOf = new Map(runs.map(({ id, record }) => [id, record.condition]))
  return {
    harness,
    model,
    effort,
    grader: graderLabel(grader),
    stopped: stops.get(graderLabel(grader)) ?? null,
    conditions,
    verdicts,
    tie,
    why: await whysOf({ verdicts, tie, judgements }, conditionOf, judging),
    judgements,
  }
}
