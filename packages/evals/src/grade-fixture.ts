import { join } from 'node:path'

import { type CohortRuns, gradeCohort, type GradingContext } from './grade-cohort.ts'
import { narrowToPair } from './grade-pair.ts'
import { inSequence } from './in-sequence.ts'
import { JUDGEMENT_LOG_FILE, openJudgementLog } from './judgement-log.ts'
import type { Fixture } from './load-fixture.ts'
import { readRuns, type StoredRun } from './read-runs.ts'
import { assertRegistered, registrationOf } from './registration.ts'
import type { Scorecard } from './scorecard.ts'
import { writeScorecard } from './write-scorecard.ts'

/** A graded fixture: its scorecard, and the same as Markdown for a reader. */
export interface GradedFixture {
  readonly scorecard: Scorecard
  readonly report: string
}

/**
 * Groups runs into cohorts of one harness, model and effort, in the order each first ran.
 *
 * @param runs - Every run of the fixture.
 * @returns The cohorts.
 */
function cohortsOf(runs: readonly StoredRun[]): CohortRuns[] {
  const cohorts = new Map<string, [StoredRun, ...StoredRun[]]>()
  for (const run of runs) {
    const { harness, model, effort } = run.record
    const key = JSON.stringify([harness, model, effort])
    const cohort = cohorts.get(key)
    if (cohort === undefined) cohorts.set(key, [run])
    else cohort.push(run)
  }
  return [...cohorts.values()]
}

/**
 * Everything a run's diff could hold that names the run: folder names, harnesses, models and
 * skills. A condition's own name is left out: the agent is never told it, and `none` and
 * `current` are ordinary words in code.
 *
 * @param runs - Every run of the fixture.
 * @returns The labels.
 */
function labelsOf(runs: readonly StoredRun[]): string[] {
  const labels = runs.flatMap(({ id, record }) => [
    id,
    record.harness,
    record.model,
    ...record.skills,
  ])
  return [...new Set(labels)]
}

/**
 * Grades a fixture's runs into a scorecard, written beside them as `scorecard.json` and
 * `scorecard.md`.
 * Runs are graded in cohorts of one harness, model and effort; within each, every run's checks
 * are replayed on its diff, and the grader picked for its harness judges each cross-condition
 * pair of runs, blinded, in both orders. Each judgement goes to the fixture's judgement log as it
 * is made, and a rerun reuses those that didn't fail. A grader that fails too many judgements
 * in a row, as on a usage limit, is stopped: its cohorts' remaining judgements are skipped, and
 * the other grader's cohorts are graded. Given a pair of conditions, only their runs are graded
 * and settled, into a scorecard of their own, from the same judgement log.
 *
 * @param fixture - The fixture as it stands.
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param context - Commands, clock, parent environment and graders.
 * @param pair - Two conditions to grade alone, or undefined for every condition.
 * @returns The scorecard and its Markdown report.
 * @throws EvalsError `no-runs` when the fixture or either of the pair has none, `bad-condition`
 *   when the pair isn't two different names, `bad-run` when a run folder is
 *   malformed, and `not-registered` when a run was made under another rubric, keep rule,
 *   checks or check scripts.
 */
export async function gradeFixture(
  fixture: Fixture,
  runsDir: string,
  context: GradingContext,
  pair?: readonly string[],
): Promise<GradedFixture> {
  const dir = join(runsDir, fixture.name)
  const runs = await readRuns(dir)
  assertRegistered(
    fixture,
    runs.map(({ dir: runDir, record }) => ({ dir: runDir, registration: record.registration })),
  )
  const labels = labelsOf(runs)
  const registration = registrationOf(fixture)
  const log = await openJudgementLog(join(dir, JUDGEMENT_LOG_FILE), registration)
  const stops = new Map<string, string>()
  const graded = pair === undefined ? { fixture, runs } : narrowToPair(fixture, runs, pair)
  const scorecard: Scorecard = {
    fixture: fixture.name,
    registration,
    keep: graded.fixture.keep,
    cohorts: await inSequence(cohortsOf(graded.runs), (cohort) =>
      gradeCohort(cohort, { fixture: graded.fixture, labels, log, stops, context }),
    ),
  }
  return { scorecard, report: await writeScorecard(dir, scorecard, pair) }
}
