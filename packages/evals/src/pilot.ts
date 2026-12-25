import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { alphaOf } from './keep-rule.ts'
import { type PilotChecks, pilotChecks } from './pilot-checks.ts'
import { judgeRoundRobin, type PilotJudging } from './pilot-judging.ts'
import { pilotRuns, type PilotRunsRequest } from './pilot-runs.ts'
import { type PilotSizes, sizeCohorts } from './pilot-sizes.ts'
import { toJson } from './run-record.ts'
import { splitVariance, type VarianceSplit } from './run-variance.ts'
import { priced, type Spend } from './spend.ts'

/** What to pilot, and the margin a cohort must find. */
export interface PilotRequest extends PilotRunsRequest {
  /** Where run folders go, one subfolder per fixture. */
  readonly runsDir: string
  /** One condition's score less the other's, over 0 and at most 1, as the keep rule's margin. */
  readonly margin: number
}

/** What a pilot found: whether a task can show a difference, and the cohort it needs to. */
export interface Pilot
  extends
    PilotChecks,
    PilotSizes,
    Pick<PilotJudging, 'grader' | 'allTied' | 'leftOut' | 'stopped'> {
  readonly fixture: string
  readonly registration: string
  readonly condition: string
  readonly harness: string
  readonly model: string
  readonly effort: string
  /** The runs' ids, in the order they started. */
  readonly runs: readonly string[]
  /** Null when fewer than three runs had all their verdicts. */
  readonly variance: VarianceSplit | null
  /** The margin asked for. */
  readonly margin: number
  /** What the runs and judgements cost, whenever they were made. */
  readonly cost: Spend
  /** What a cohort of the recommended size would: two conditions, each pair judged once. */
  readonly forecast: Spend | null
}

/** A pilot, how many of its runs were made just now, and the file that holds it. */
export interface Piloted {
  readonly pilot: Pilot
  readonly made: number
  readonly file: string
}

/**
 * Pilots a task on one condition's runs before a cohort is paid for: reads or makes the runs,
 * counts their checks' passes, judges the runs against each other, and sizes a cohort from how
 * much they vary. The result is written beside the runs as `pilot-<condition>.json`.
 *
 * @param request - The fixture, condition, runs and margin.
 * @param context - What checks and grading reach.
 * @returns The pilot.
 * @throws EvalsError as {@link pilotRuns} and {@link pilotChecks} do.
 */
export async function pilot(
  request: PilotRequest,
  context: Parameters<typeof judgeRoundRobin>[2]['context'],
): Promise<Piloted> {
  const { fixture, condition, margin } = request
  const dir = join(request.runsDir, fixture.name)
  const { runs, made, registration, log } = await pilotRuns(request, dir)
  const { harness, model, effort } = runs[0].record
  const checked = await pilotChecks(fixture, runs, { registration, context })
  const judging = await judgeRoundRobin(fixture, runs, { log, context })
  const variance = splitVariance(judging.outcomes)
  const { sizes, recommended } = sizeCohorts(variance, margin, alphaOf(fixture.keep))
  const costs = {
    runs: runs.map(({ record }) => record.costUsd),
    judgements: judging.costs,
  }
  const result: Pilot = {
    fixture: fixture.name,
    registration,
    condition,
    harness,
    model,
    effort,
    runs: runs.map(({ id }) => id),
    ...checked,
    grader: judging.grader,
    allTied: judging.allTied,
    leftOut: judging.leftOut,
    stopped: judging.stopped,
    variance,
    sizes,
    margin,
    recommended,
    cost: priced(costs, { runs: runs.length, judgements: judging.costs.length }),
    forecast:
      recommended === null
        ? null
        : priced(costs, { runs: 2 * recommended, judgements: recommended ** 2 }),
  }
  const file = join(dir, `pilot-${condition}.json`)
  await writeFile(file, toJson(result))
  return { pilot: result, made, file }
}
