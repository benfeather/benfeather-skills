import type { Amendment } from './check-record.ts'
import { EvalsError } from './evals-error.ts'
import type { Exec } from './exec.ts'
import { committedVersions } from './fixture-history.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import { type RegisteredRun, registrationOf } from './registration.ts'

/**
 * Lists the names whose values differ between two records.
 *
 * @param was - The earlier record.
 * @param now - The later one.
 * @returns The names changed, dropped or added.
 */
function changedKeys(
  was: Readonly<Record<string, string>>,
  now: Readonly<Record<string, string>>,
): string[] {
  return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter(
    (key) => was[key] !== now[key],
  )
}

/**
 * Lists a fixture's checks.
 *
 * @param fixture - The fixture.
 * @returns What each check runs or asks, by its name.
 */
function testsOf(fixture: Fixture): Record<string, string> {
  return Object.fromEntries(fixture.checks.map(({ name, ...test }) => [name, JSON.stringify(test)]))
}

/**
 * Finds how a fixture's checks differ from those a run was registered under, by looking for the
 * version that has the run's own registration. Everything else registered must be as it was.
 *
 * @param fixture - The fixture as it stands.
 * @param run - The run.
 * @param versions - The fixture's earlier versions.
 * @returns The amendment, or null when the run was registered under the fixture as it stands.
 * @throws EvalsError `not-registered` when no version is the run's, or more than checks changed.
 */
function amendmentOf(
  fixture: Fixture,
  run: RegisteredRun,
  versions: readonly Fixture[],
): Amendment | null {
  const from = run.record.registration
  if (from === registrationOf(fixture)) return null
  const was = versions.find((version) => registrationOf(version) === from)
  if (was === undefined) {
    throw new EvalsError(
      'not-registered',
      `no committed version of ${fixture.name} is the one ${run.dir} was made under, so what changed can't be told`,
    )
  }
  const { checks, checkFiles } = fixture
  if (registrationOf({ ...was, checks, checkFiles }) !== registrationOf(fixture)) {
    throw new EvalsError(
      'not-registered',
      `${fixture.name}'s rubric, keep rule or graderSeesRun changed after ${run.dir} ran, not its checks alone; restore them, or start a new fixture`,
    )
  }
  return {
    from: registrationOf(was),
    checks: changedKeys(testsOf(was), testsOf(fixture)),
    files: changedKeys(was.checkFiles, checkFiles),
  }
}

/**
 * Finds how the fixture's checks differ from those each run was registered under.
 *
 * @param fixture - The fixture as it stands.
 * @param runs - The runs.
 * @param exec - Runs git.
 * @returns Each run with its amendment, null for one registered under the fixture as it stands.
 * @throws EvalsError `not-registered` when more than the checks changed for one of them, or no
 *   committed version tells.
 */
export async function amendmentsFor(
  fixture: Fixture,
  runs: readonly StoredRun[],
  exec: Exec,
): Promise<{ readonly run: StoredRun; readonly amendment: Amendment | null }[]> {
  const registration = registrationOf(fixture)
  const amended = runs.some(({ record }) => record.registration !== registration)
  const versions = amended ? await committedVersions(fixture, exec) : []
  return runs.map((run) => ({ run, amendment: amendmentOf(fixture, run, versions) }))
}
