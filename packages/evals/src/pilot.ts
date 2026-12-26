import { join } from 'node:path'

import { alphaOf } from './keep-rule.ts'
import { type PilotChecks, pilotChecks } from './pilot-checks.ts'
import { type FiledPilot, writePilot } from './pilot-files.ts'
import { judgeRoundRobin, type PilotJudging, UNJUDGED } from './pilot-judging.ts'
import { pilotRuns, type PilotRunsRequest } from './pilot-runs.ts'
import { type PilotSizes, sizeCohorts } from './pilot-sizes.ts'
import { splitVariance, type VarianceSplit } from './run-variance.ts'
import { priced, type Spend } from './spend.ts'

/** What to pilot, and the margin a cohort must find. */
export interface PilotRequest extends PilotRunsRequest {
  /** Where run folders go, one subfolder per fixture. */
  readonly runsDir: string
  /** One condition's score less the other's, over 0 and at most 1, as the keep rule's margin. */
  readonly margin: number
  /** Whether a grader judges the runs against each other, which is what gives a size. */
  readonly judged: boolean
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
  /** The keep rule's baseline: another condition is a candidate, measured against it. */
  readonly baseline: string
  readonly harness: string
  readonly model: string
  readonly effort: string
  /** The runs' ids, in the order they started. */
  readonly runs: readonly string[]
  /** Null when fewer than three runs had all their verdicts, as when none was judged. */
  readonly variance: VarianceSplit | null
  /** The margin asked for. */
  readonly margin: number
  /** What the runs and judgements cost, whenever they were made. */
  readonly cost: Spend
  /** What a cohort of the recommended size would: two conditions, each pair judged once. */
  readonly forecast: Spend | null
}

/** A pilot, how many of its runs were made just now, its file and the pilots beside it. */
export interface Piloted extends FiledPilot {
  readonly pilot: Pilot
  readonly made: number
}

/**
 * Pilots a task on one condition's runs before a cohort is paid for: reads or makes the runs,
 * counts their checks' passes and, unless asked not to, judges the runs against each other and sizes
 * a cohort from how much they vary. The result is written beside the runs as `pilot-<condition>.json`.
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
  const { fixture, condition, margin, judged } = request
  const dir = join(request.runsDir, fixture.name)
  const { runs, made, registration, log } = await pilotRuns(request, dir)
  const { harness, model, effort } = runs[0].record
  const checked = await pilotChecks(fixture, runs, { registration, context, judged })
  const judging = judged ? await judgeRoundRobin(fixture, runs, { log, context }) : UNJUDGED
  const variance = splitVariance(judging.outcomes)
  const { sizes, recommended } = sizeCohorts(
    judging.allTied ? null : variance,
    margin,
    alphaOf(fixture.keep),
  )
  const costs = {
    runs: runs.map(({ record }) => record.costUsd),
    judgements: judging.costs,
  }
  const result: Pilot = {
    fixture: fixture.name,
    registration,
    condition,
    baseline: fixture.keep.baseline,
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
  return { pilot: result, made, ...(await writePilot(dir, result)) }
}
