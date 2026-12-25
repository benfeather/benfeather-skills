import type { Better } from '../src/judge.ts'
import { crossPairs, type Orders } from '../src/pair-order.ts'
import {
  type CheckedRun,
  type ConditionSummary,
  type Judgement,
  summarise,
} from '../src/scorecard.ts'

/** A run of a judged cohort: its id is its place in the list the cohort was made from. */
export interface PlacedRun {
  readonly place: number
  readonly condition: string
}

/**
 * A run with no checks, as grading holds it.
 *
 * @param run - Its place and condition.
 * @returns The run.
 */
function checkedRun(run: PlacedRun): CheckedRun {
  const id = String(run.place)
  return {
    run: {
      id,
      dir: id,
      record: {
        condition: run.condition,
        skills: [],
        harness: 'fake',
        model: 'fake-standard',
        effort: 'medium',
        startedAt: '2026-12-07T00:00:00.000Z',
        exitCode: 0,
        turns: 1,
        tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      },
      activated: false,
      activation: [],
      diff: '',
      checks: [],
    },
    checks: [],
  }
}

/**
 * Judges every two runs of different conditions, and summarises the cohort.
 *
 * @param conditions - Each run's condition.
 * @param judge - Which of two runs is better, or null for an unreadable verdict.
 * @param orders - How many orders each pair is judged in.
 * @returns One summary per condition.
 */
export function judgedCohort(
  conditions: readonly string[],
  judge: (a: PlacedRun, b: PlacedRun) => Better,
  orders: Orders = 'both',
): ConditionSummary[] {
  const placed = conditions.map((condition, place): PlacedRun => ({ place, condition }))
  const checked = placed.map((run) => checkedRun(run))
  const runs = checked.map(({ run }, place) => ({ ...run, place, condition: run.record.condition }))
  const judgements = crossPairs(runs, orders).map(([a, b]): Judgement => {
    const pair = { a: a.id, b: b.id, input: '', reason: 'fake' }
    const better = judge(a, b)
    const verdict = better === null ? { better, unreadable: 'malformed' as const } : { better }
    return Object.assign(pair, verdict)
  })
  return summarise(checked, judgements)
}
