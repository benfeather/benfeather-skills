import { graderInput } from './grader-input.ts'
import type { Harness } from './harness.ts'
import { inSequence } from './in-sequence.ts'
import type { JudgeContext } from './judge.ts'
import { type GraderStops, graderLabel, judgePairs } from './judge-pairs.ts'
import type { JudgementLog } from './judgement-log.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import { runChecks } from './run-checks.ts'
import { type Cohort, keepVerdicts, summarise, tieVerdict } from './scorecard.ts'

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

/** What grading a cohort needs besides its runs. */
export interface CohortGrading {
  readonly fixture: Fixture
  /** Everything that names a run or its condition, for the grader's input to leave out. */
  readonly labels: readonly string[]
  /** The fixture's judgement log, to resume from and record to. */
  readonly log: JudgementLog
  /** The fixture's stopped graders, to skip and to add to. */
  readonly stops: GraderStops
  readonly context: GradingContext
}

/**
 * Pairs every two runs of different conditions, each pair in both orders, so a grader's
 * preference for the first or second change cancels out.
 *
 * @param runs - A cohort's runs.
 * @returns The ordered pairs: change A, then change B.
 */
function crossPairs(runs: readonly StoredRun[]): (readonly [StoredRun, StoredRun])[] {
  return runs.flatMap((a, index) =>
    runs
      .slice(index + 1)
      .flatMap((b) =>
        b.record.condition === a.record.condition ? [] : [[a, b] as const, [b, a] as const],
      ),
  )
}

/**
 * Grades one cohort: replays the fixture's checks on each run's diff, then has the grader for
 * the cohort's harness judge every cross-condition pair of runs, blinded, in both orders. A
 * stopped grader's pairs are skipped.
 *
 * @param runs - The cohort's runs.
 * @param grading - The fixture, labels and context.
 * @returns The cohort's part of the scorecard.
 * @throws EvalsError `command-failed` when a run's diff does not apply.
 */
export async function gradeCohort(runs: CohortRuns, grading: CohortGrading): Promise<Cohort> {
  const { fixture, labels, log, stops, context } = grading
  const { harness, model, effort } = runs[0].record
  const grader = context.graderFor(harness)
  const checked = await inSequence(runs, async (run) => ({
    run,
    checks: await runChecks(fixture, run.diff, context),
  }))
  const pairs = crossPairs(runs).map(([a, b]) => ({
    a: a.id,
    b: b.id,
    input: graderInput(fixture, [a.diff, b.diff], labels),
  }))
  const judgements = await judgePairs(pairs, { grader, log, stops, context })
  const conditions = summarise(checked, judgements)
  return {
    harness,
    model,
    effort,
    grader: graderLabel(grader),
    stopped: stops.get(graderLabel(grader)) ?? null,
    conditions,
    verdicts: keepVerdicts(conditions, fixture.keep),
    tie: tieVerdict(conditions, fixture.keep),
    judgements,
  }
}
