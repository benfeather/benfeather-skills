import { join } from 'node:path'

import { JUDGEMENT_LOG_FILE, type JudgementLog, openJudgementLog } from './judgement-log.ts'
import { assertNoneFailedEmpty } from './failed-runs.ts'
import type { Fixture } from './load-fixture.ts'
import { readRuns, type StoredRun } from './read-runs.ts'
import { assertRegistered, registrationOf } from './registration.ts'

/**
 * Opens a fixture's judgement log, which also recalls the judgements made under a registration
 * its runs were amended from: only checks changed since, and a grader never sees those.
 *
 * @param file - The log's file.
 * @param registration - The fixture's registration.
 * @param runs - Every run of the fixture, each standing under it.
 * @returns The log, which records under the fixture's registration alone.
 */
async function openLog(
  file: string,
  registration: string,
  runs: readonly StoredRun[],
): Promise<JudgementLog> {
  const log = await openJudgementLog(file, registration)
  const amended = runs.flatMap(({ checks }) =>
    checks.flatMap(({ registration: checked, amendment }) =>
      amendment === null ? [checked] : [checked, amendment.from],
    ),
  )
  const others = [...new Set(amended)].filter((each) => each !== registration)
  const earlier = await Promise.all(others.map((each) => openJudgementLog(file, each)))
  const logs = [log, ...earlier]
  return {
    ...log,
    recall: (key) => logs.map((each) => each.recall(key)).find((verdict) => verdict !== undefined),
    asked: (sides) => logs.some((each) => each.asked(sides)),
  }
}

/** A fixture's runs, all standing under its registration, and the judgements made of them. */
export interface RegisteredRuns {
  readonly runs: readonly StoredRun[]
  readonly registration: string
  readonly log: JudgementLog
}

/**
 * Reads a fixture's runs for grading.
 *
 * @param fixture - The fixture as it stands.
 * @param dir - Its folder of runs.
 * @returns The runs, their registration and their judgement log.
 * @throws EvalsError as `readRuns`, `assertNoneFailedEmpty` and `assertRegistered` do.
 */
export async function readRegistered(fixture: Fixture, dir: string): Promise<RegisteredRuns> {
  const runs = await readRuns(dir)
  assertNoneFailedEmpty(runs, dir)
  assertRegistered(fixture, runs)
  const registration = registrationOf(fixture)
  const log = await openLog(join(dir, JUDGEMENT_LOG_FILE), registration, runs)
  return { runs, registration, log }
}
