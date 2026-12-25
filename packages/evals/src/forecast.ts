import { join } from 'node:path'

import { EvalsError } from './evals-error.ts'
import { failedEmpty } from './failed-runs.ts'
import { dollars } from './format-cost.ts'
import { answeredCosts, JUDGEMENT_LOG_FILE } from './judgement-log.ts'
import { readRuns, type StoredRun } from './read-runs.ts'
import { priced, type Spend } from './spend.ts'

/** What is left of a cohort to pay for. */
export type CohortLeft = Pick<Spend, 'runs' | 'judgements'>

/**
 * Reads the runs a fixture has so far, less those a usage limit stopped before they cost anything.
 *
 * @param dir - Its folder of runs.
 * @returns The runs, none when it has no folder yet.
 * @throws EvalsError `bad-run` as `readRuns` does.
 */
async function runsSoFar(dir: string): Promise<readonly StoredRun[]> {
  const runs = await readRuns(dir).catch((error: unknown) => {
    if (error instanceof EvalsError && error.reason === 'no-runs') return []
    throw error
  })
  return runs.filter((run) => !failedEmpty(run))
}

/**
 * Says what some runs or judgements will cost, and what sets the price.
 *
 * @param what - How many of which, such as `at most 36 judgements`.
 * @param usd - Their cost in dollars, or null when no recorded one says what it cost.
 * @param basis - The recorded ones that set the price.
 * @returns The text.
 */
function part(what: string, usd: number | null, basis: string): string {
  return usd === null
    ? `${what}, at an unknown cost (none is recorded here with its cost)`
    : `${what}, about ${dollars(usd)} at the mean of ${basis}`
}

/**
 * Prices what is left of a cohort by what the fixture's recorded runs and judgements cost, each at
 * the mean of its kind.
 *
 * @param dir - The fixture's folder of runs, which may not exist yet.
 * @param left - The runs to make and the most judgements to ask for.
 * @returns One line: the runs, the judgements and, when there are both and each has a price, the total.
 * @throws EvalsError `bad-run` when a subfolder is not a run folder.
 */
export async function forecast(dir: string, left: CohortLeft): Promise<string> {
  const runs = await runsSoFar(dir)
  const judgements = await answeredCosts(join(dir, JUDGEMENT_LOG_FILE))
  const costs = { runs: runs.map(({ record }) => record.costUsd), judgements }
  const counts = [...Map.groupBy(runs, ({ record }) => record.condition)].map(
    ([condition, made]) => `${condition} ${made.length}`,
  )
  const runsUsd = priced(costs, { ...left, judgements: 0 }).usd
  const judgementsUsd = priced(costs, { ...left, runs: 0 }).usd
  const { usd } = priced(costs, left)
  return [
    ...(left.runs === 0
      ? []
      : [part(`${left.runs} runs`, runsUsd, `those recorded (${counts.join(', ')})`)]),
    ...(left.judgements === 0
      ? []
      : [
          part(
            `at most ${left.judgements} judgements`,
            judgementsUsd,
            `the ${judgements.length} recorded`,
          ),
        ]),
    ...(usd === null || left.runs === 0 || left.judgements === 0 ? [] : [`${dollars(usd)} in all`]),
  ].join('; ')
}
