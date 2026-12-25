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

/** A behaviour count that no longer finds on a run what it first found. */
export interface ChangedCount {
  /** The run folder's name. */
  readonly run: string
  readonly count: string
  /** What it finds now. */
  readonly happened: boolean | null
}

/** Runs whose standing check and count results aren't the ones recorded when they ended, and why. */
export interface Recheck {
  /** How the checks and counts differ from those the runs were registered under; null when replayed as they were. */
  readonly amendment: Amendment | null
  /** The run folders' names. */
  readonly runs: readonly string[]
  /** How many of the runs were first checked by the recheck, so what changed isn't known. */
  readonly unrecorded: number
  /** The results that differ from the first recorded, on the other runs. */
  readonly changed: readonly ChangedResult[]
  /** The counts that differ from the first recorded, on the other runs; absent when none does. */
  readonly changedCounts?: readonly ChangedCount[]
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
 * Finds the behaviour counts whose standing result on a run isn't the one first recorded.
 *
 * @param run - The run folder's name.
 * @param record - Every pass over it.
 * @returns Each such count; one the first pass didn't hold is left out.
 */
function recountedIn(run: string, record: CheckRecord): ChangedCount[] {
  const first = new Map(
    record
      .slice(0, 1)
      .flatMap(({ counts = [] }) => counts.map(({ name, happened }) => [name, happened])),
  )
  const now = record.slice(-1).flatMap(({ counts = [] }) => counts)
  return now.flatMap(({ name, happened }) =>
    first.has(name) && first.get(name) !== happened ? [{ run, count: name, happened }] : [],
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
    const { runs: ids, unrecorded, changed, changedCounts = [] } = groups.get(key) ?? NO_RUNS
    const recounted = [...changedCounts, ...recountedIn(id, checks)]
    groups.set(key, {
      amendment,
      runs: [...ids, id],
      unrecorded: unrecorded + (checks.length === 1 ? 1 : 0),
      changed: [...changed, ...changedIn(id, checks)],
      ...(recounted.length > 0 ? { changedCounts: recounted } : {}),
    })
  }
  return [...groups.values()]
}
