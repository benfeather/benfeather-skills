import { EvalsError } from './evals-error.ts'
import type { CohortRuns } from './grade-cohort.ts'
import { cohortsOf } from './grade-fixture.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import { type RegisteredRuns, readRegistered } from './registered-runs.ts'

/** What a pilot's runs were made with, or are to be; what is absent is left open. */
export interface RunLike {
  readonly harness?: string | undefined
  readonly tier?: string | undefined
  readonly effort?: string | undefined
}

/** Which runs a pilot is of, and how to make those not recorded yet. */
export interface PilotRunsRequest extends RunLike {
  readonly fixture: Fixture
  /** The condition's name, as its runs record it. */
  readonly condition: string
  /** How many runs to pilot. */
  readonly count: number
  /**
   * Makes that many runs of the condition, like the recorded ones they join (whose `model` they
   * must share) or, when none is recorded, like the request.
   */
  readonly makeRuns: (count: number, like: RunLike & { readonly model?: string }) => Promise<void>
}

/** A pilot's runs, all of one harness, model and effort, and how many of them it made. */
export interface PilotRuns extends RegisteredRuns {
  readonly runs: CohortRuns
  readonly made: number
}

/**
 * Picks the recorded runs a pilot is of.
 *
 * @param runs - Every recorded run of the fixture.
 * @param request - The condition, and what its runs were made with.
 * @returns Its runs, in the order they started; none when none matches.
 * @throws EvalsError `many-cohorts` when they are of more than one harness, model or effort.
 */
function matching(runs: readonly StoredRun[], request: PilotRunsRequest): readonly StoredRun[] {
  const { condition, harness, tier, effort } = request
  const found = runs.filter(({ record }) =>
    [
      [condition, record.condition],
      [harness, record.harness],
      [tier, record.tier],
      [effort, record.effort],
    ].every(([wanted, has]) => wanted === undefined || wanted === has),
  )
  const cohorts = cohortsOf(found)
  if (cohorts.length > 1) {
    const names = cohorts.map(
      ([{ record }]) => `${record.harness} ${record.model} at ${record.effort} effort`,
    )
    throw new EvalsError(
      'many-cohorts',
      `${condition} has runs of ${names.join(', and of ')}: choose with --harness, --tier or --effort, or pilot in another runs folder`,
    )
  }
  return found
}

/**
 * Reads the runs a fixture has so far.
 *
 * @param fixture - The fixture.
 * @param dir - Its folder of runs.
 * @returns The runs, none when it has no folder yet.
 * @throws EvalsError as `readRegistered` does otherwise.
 */
async function recordedSoFar(fixture: Fixture, dir: string): Promise<readonly StoredRun[]> {
  try {
    return (await readRegistered(fixture, dir)).runs
  } catch (error) {
    if (error instanceof EvalsError && error.reason === 'no-runs') return []
    throw error
  }
}

/**
 * Gets a pilot its runs: the condition's first recorded ones, and new ones only for what is
 * missing. A fixture that changed since its runs were made is refused before any is made.
 *
 * @param request - Which runs, how many, and how to make them.
 * @param dir - The fixture's folder of runs.
 * @returns The runs.
 * @throws EvalsError `many-cohorts` when the recorded runs could be of several, `no-runs` when
 *   the runs made aren't the condition's, and as
 *   `readRegistered` and `makeRuns` do.
 */
export async function pilotRuns(request: PilotRunsRequest, dir: string): Promise<PilotRuns> {
  const { fixture, condition, count, makeRuns } = request
  const recorded = matching(await recordedSoFar(fixture, dir), request)
  const made = Math.max(0, count - recorded.length)
  if (made > 0) await makeRuns(made, recorded[0]?.record ?? request)
  const { runs, registration, log } = await readRegistered(fixture, dir)
  const [first, ...rest] = matching(runs, request)
  if (first === undefined) throw new EvalsError('no-runs', `no ${condition} run was recorded`)
  return { runs: [first, ...rest.slice(0, count - 1)], made, registration, log }
}
