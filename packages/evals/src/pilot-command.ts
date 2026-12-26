import type { ConditionChoice } from './build-condition.ts'
import {
  chosenCount,
  chosenMargin,
  EFFORTS,
  leanestGrader,
  oneOf,
  TIERS,
  UsageError,
} from './cli-options.ts'
import { formatPilot } from './format-pilot.ts'
import { loadFixture } from './load-fixture.ts'
import { recordedName, runMaker, type RunMaking } from './make-pilot-runs.ts'
import { pilot } from './pilot.ts'
import type { RunLike } from './pilot-runs.ts'

/** The `pilot` command's flags. */
export interface PilotFlags extends RunLike, Omit<ConditionChoice, 'condition'> {
  /** The fixture folder. */
  readonly fixture: string
  /** Where run folders go, one subfolder per fixture. */
  readonly runs: string
  readonly condition?: string | undefined
  readonly count?: string | undefined
  readonly margin?: string | undefined
  readonly grader?: string | undefined
  readonly 'no-judge'?: boolean | undefined
}

/** What the `pilot` command prints, and whether the judgements it asked for could be made and read. */
export interface PilotReport {
  readonly report: string
  readonly ok: boolean
}

/**
 * Pilots a fixture, as `skill-evals pilot` does.
 *
 * @param flags - The flags' values.
 * @param reach - What making runs and grading them reaches.
 * @returns The report.
 * @throws UsageError when a flag's value is none it takes, and EvalsError as `pilot`, `loadFixture`
 *   and `runMaker` do.
 */
export async function pilotCommand(
  flags: PilotFlags,
  reach: Pick<RunMaking, 'context' | 'harnessNamed' | 'notify'>,
): Promise<PilotReport> {
  const { runs: runsDir, plant, skills, commit, as, instruct, harness, tier, effort } = flags
  const choice = { condition: flags.condition ?? 'none', plant, skills, commit, as, instruct }
  const like = {
    harness: harness === undefined ? undefined : reach.harnessNamed(harness).name,
    tier: tier === undefined ? undefined : oneOf('tier', tier, TIERS),
    effort: effort === undefined ? undefined : oneOf('effort', effort, EFFORTS),
  }
  const judged = flags['no-judge'] !== true
  if (!judged && (flags.grader ?? flags.margin) !== undefined) {
    throw new UsageError('--no-judge takes no --grader or --margin, which only judging uses')
  }
  const count = chosenCount(flags.count)
  const margin = chosenMargin(flags.margin)
  const graderFor = leanestGrader(flags.grader)
  const fixture = await loadFixture(flags.fixture, reach.context.exec)
  const piloted = await pilot(
    {
      ...like,
      fixture,
      runsDir,
      condition: recordedName(choice),
      count,
      margin,
      judged,
      makeRuns: runMaker(choice, { ...reach, fixture, runsDir }),
    },
    { ...reach.context, graderFor },
  )
  const { variance, stopped } = piloted.pilot
  return { report: formatPilot(piloted), ok: !judged || (variance !== null && stopped === null) }
}
