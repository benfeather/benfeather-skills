import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { graderInput, type ShownRun } from './grader-input.ts'
import type { Pair } from './judge-pairs.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import { readAccount } from './run-account.ts'
import { RUN_FILES } from './run-record.ts'

/**
 * Pairs every two runs of different conditions, each pair in both orders, so a grader's
 * preference for the first or second change cancels out.
 *
 * @param runs - A cohort's runs.
 * @returns The ordered pairs: change A, then change B.
 */
function crossPairs<T extends StoredRun>(runs: readonly T[]): (readonly [T, T])[] {
  return runs.flatMap((a, index) =>
    runs
      .slice(index + 1)
      .flatMap((b) =>
        b.record.condition === a.record.condition ? [] : [[a, b] as const, [b, a] as const],
      ),
  )
}

/**
 * Reads what the grader is shown of a run beyond its diff, when the fixture asks for it.
 *
 * @param run - The run.
 * @param fixture - The fixture.
 * @returns The run, with its account if the grader is to see it.
 */
async function shownRun(run: StoredRun, fixture: Fixture): Promise<StoredRun & ShownRun> {
  if (!fixture.graderSeesRun) return run
  const transcript = await readFile(join(run.dir, RUN_FILES.transcript), 'utf8')
  return { ...run, account: readAccount(transcript) }
}

/**
 * Lists every cross-condition pair of a cohort's runs, each in both orders, with the grader's
 * whole input for it.
 *
 * @param runs - The cohort's runs.
 * @param fixture - The fixture, which says whether the grader sees more than the diffs.
 * @param labels - Everything that names a run, for the input to leave out.
 * @returns The pairs.
 */
export async function crossPairInputs(
  runs: readonly StoredRun[],
  fixture: Fixture,
  labels: readonly string[],
): Promise<Pair[]> {
  const shown = await Promise.all(runs.map((run) => shownRun(run, fixture)))
  return crossPairs(shown).map(([a, b]) => ({
    a: a.id,
    b: b.id,
    input: graderInput(fixture, [a, b], labels),
  }))
}
