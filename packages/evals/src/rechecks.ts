import type { Amendment, CheckRecord } from './check-record.ts'
import type { StoredRun } from './read-runs.ts'

/** A check that no longer finds on a run what it first found. */
export interface ChangedResult {
  /** The run folder's name. */
  readonly run: string
  readonly check: string
  /** What it finds now. */
  readonly passed: boolean
}

/** Runs whose standing check results aren't the ones recorded when they ended, and why. */
export interface Recheck {
  /** How the checks differ from those the runs were registered under; null when replayed as they were. */
  readonly amendment: Amendment | null
  /** The run folders' names. */
  readonly runs: readonly string[]
  /** How many of the runs were first checked by the recheck, so what changed isn't known. */
  readonly unrecorded: number
  /** The results that differ from the first recorded, on the other runs. */
  readonly changed: readonly ChangedResult[]
}

/** A recheck before its first run is counted. */
const NO_RUNS: Omit<Recheck, 'amendment'> = { runs: [], unrecorded: 0, changed: [] }

/**
 * Finds the checks whose standing result on a run isn't the one first recorded.
 *
 * @param run - The run folder's name.
 * @param record - Every pass of its checks.
 * @returns Each such check; one the first pass didn't hold is left out.
 */
function changedIn(run: string, record: CheckRecord): ChangedResult[] {
  const first = new Map(
    record.slice(0, 1).flatMap(({ results }) => results.map(({ name, passed }) => [name, passed])),
  )
  const now = record.slice(-1).flatMap(({ results }) => results)
  return now.flatMap(({ name, passed }) =>
    first.get(name) === !passed ? [{ run, check: name, passed }] : [],
  )
}

/**
 * Gathers the runs whose checks were run again, so whoever reads their results is told.
 *
 * @param runs - The runs.
 * @returns A recheck for each way their checks were amended, and one for those replayed as they were.
 */
export function rechecksOf(runs: readonly Pick<StoredRun, 'id' | 'checks'>[]): Recheck[] {
  const groups = new Map<string, Recheck>()
  for (const { id, checks } of runs) {
    const amendment = checks.at(-1)?.amendment ?? null
    if (amendment === null && checks.length < 2) continue
    const key = JSON.stringify(amendment)
    const { runs: ids, unrecorded, changed } = groups.get(key) ?? NO_RUNS
    groups.set(key, {
      amendment,
      runs: [...ids, id],
      unrecorded: unrecorded + (checks.length === 1 ? 1 : 0),
      changed: [...changed, ...changedIn(id, checks)],
    })
  }
  return [...groups.values()]
}
