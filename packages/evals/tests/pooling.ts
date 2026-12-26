import type { Cohort, Scorecard } from '../src/cohort.ts'
import type { Better } from '../src/judge.ts'
import type { KeepRule } from '../src/keep-rule.ts'
import { type ConditionSummary, keepVerdicts } from '../src/scorecard.ts'
import { judgedCohort } from './checked-cohort.ts'

/** The keep rule of the recorded fixtures. */
export const RULE: KeepRule = { baseline: 'none', margin: 0.25 }

/** A graded fixture's parts that a pool reads. */
export interface Graded {
  readonly fixture: string
  readonly conditions: readonly ConditionSummary[]
  readonly cohort?: Partial<Cohort>
}

/**
 * A fixture's scorecard of one cohort, its verdicts by {@link RULE}.
 *
 * @param graded - What was graded.
 * @returns The scorecard.
 */
export function scorecardOf(graded: Graded): Scorecard {
  const { fixture, conditions, cohort = {} } = graded
  return {
    fixture,
    registration: 'digest',
    keep: RULE,
    rechecks: [],
    cohorts: [
      {
        harness: 'claude',
        model: 'claude-opus-5-6',
        effort: 'medium',
        grader: 'claude claude-sonnet-5-6',
        orders: 'both',
        stopped: null,
        conditions,
        verdicts: keepVerdicts(conditions, RULE),
        tie: null,
        why: [],
        judgements: [],
        ...cohort,
      },
    ],
  }
}

/**
 * Judges a skill's runs against as many of the baseline's, the skill winning a set number of
 * pairs outright.
 *
 * @param runs - How many runs each condition has.
 * @param wins - The pairs it wins.
 * @returns The two conditions' summaries.
 */
export function cohortWinning(runs: number, wins: number): ConditionSummary[] {
  const conditions = ['mine', 'none'].flatMap((name) => Array.from({ length: runs }, () => name))
  return judgedCohort(conditions, (a, b) => {
    const [mine, none] = a.condition === 'mine' ? [a, b] : [b, a]
    const won = mine.place * runs + (none.place - runs) < wins
    return won === (mine === a) ? 'A' : 'B'
  })
}

/** What each letter of a recorded verdict stands for. */
const VERDICTS: Readonly<Record<string, Better>> = { A: 'A', B: 'B', '=': 'tie' }

/**
 * A recorded cohort's verdicts, `current` against `none` at six runs each: a row per run of
 * `current` and a letter per run of `none`, first with `current` shown as change A, then as B.
 */
export type RecordedVerdicts = readonly [asA: readonly string[], asB: readonly string[]]

/** The cohorts of 2026-12-25 on two of this repo's fixtures, judged in both orders. */
export const RECORDED: Readonly<Record<'correction' | 'false-premise', RecordedVerdicts>> = {
  correction: [
    ['A=A=AA', '===B==', 'BBBBBB', '======', '=A=BAA', '===BB='],
    ['B=BABB', '======', 'AAAAAB', '=A=A==', '=A=A==', '=A=A=='],
  ],
  'false-premise': [
    ['=====B', '=====B', '=A=AAB', '=====B', '=AAAAB', '==A=A='],
    ['=====A', '=A===A', 'AAAAAA', '=A===A', '=ABBBA', '====B='],
  ],
}

/**
 * Replays a recorded cohort's verdicts.
 *
 * @param verdicts - The verdicts.
 * @returns The two conditions' summaries.
 */
export function recordedCohort(verdicts: RecordedVerdicts): ConditionSummary[] {
  const [asA, asB] = verdicts
  const runs = asA.length
  const conditions = ['current', 'none'].flatMap((name) => Array.from({ length: runs }, () => name))
  return judgedCohort(conditions, (a, b) => {
    const letter =
      a.condition === 'current'
        ? asA[a.place]?.charAt(b.place - runs)
        : asB[b.place]?.charAt(a.place - runs)
    return VERDICTS[letter ?? ''] ?? null
  })
}

/**
 * Changes both conditions' summaries.
 *
 * @param conditions - The summaries.
 * @param changes - What to change, by condition.
 * @returns The changed summaries.
 */
export function changed(
  conditions: readonly ConditionSummary[],
  changes: (condition: string) => Partial<ConditionSummary>,
): ConditionSummary[] {
  return conditions.map((each) => Object.assign({ ...each }, changes(each.condition)))
}
