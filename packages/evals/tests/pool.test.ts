import { describe, expect, it } from 'vitest'

import { poolScorecards } from '../src/pool.ts'
import type { ConditionSummary } from '../src/scorecard.ts'
import { changed, cohortWinning, RECORDED, recordedCohort, RULE, scorecardOf } from './pooling.ts'

/**
 * Pools fixtures of one cohort each.
 *
 * @param fixtures - Each fixture's summaries, by its name.
 * @param condition - The condition pooled.
 * @returns The cohort they pool to.
 */
function poolOf(
  fixtures: Readonly<Record<string, readonly ConditionSummary[]>>,
  condition = 'mine',
) {
  const scorecards = Object.entries(fixtures).map(([fixture, conditions]) =>
    scorecardOf({ fixture, conditions }),
  )
  const [cohort, ...others] = poolScorecards(scorecards, condition, RULE).cohorts
  expect(others).toEqual([])
  return cohort!
}

/**
 * Gives the conditions' runs the shares of checks they pass.
 *
 * @param conditions - The summaries.
 * @param mine - The skill's share.
 * @param none - The baseline's.
 * @returns The summaries with their check pass rates.
 */
function passing(
  conditions: readonly ConditionSummary[],
  mine: number,
  none: number,
): ConditionSummary[] {
  return changed(conditions, (condition) => ({ checkPassRate: condition === 'none' ? none : mine }))
}

describe('poolScorecards', () => {
  it('matches the hand-worked verdict on two recorded cohorts', () => {
    const { verdict, fixtures } = poolOf(
      {
        correction: recordedCohort(RECORDED.correction),
        'false-premise': recordedCohort(RECORDED['false-premise']),
      },
      'current',
    )
    // `current` won 15.5 and 16.75 of 36 pairs. Listing all 924 × 924 ways to relabel twelve
    // ranked runs, six each, in both, 556,170 win at least 32.25 of the 72.
    expect(fixtures.map(({ score }) => score! * 36)).toEqual([
      expect.closeTo(15.5, 9),
      expect.closeTo(16.75, 9),
    ])
    expect(verdict).toEqual({
      condition: 'current',
      baseline: 'none',
      margin: expect.closeTo(32.25 / 36 - 1, 12),
      p: expect.closeTo(556_170 / 924 ** 2, 12),
      keep: false,
    })
  })

  it.each([
    ['keeps', 6, 36],
    ['cuts', 6, 20],
  ])('gives a pool of one that fixture’s own verdict, when it %s', (_, runs, wins) => {
    const conditions = cohortWinning(runs, wins)
    const own = scorecardOf({ fixture: 'one', conditions }).cohorts[0]!.verdicts[0]
    const { verdict, carriedBy } = poolOf({ one: conditions })
    expect(verdict).toEqual(own)
    expect(carriedBy).toEqual([])
  })

  it('withholds a pool of one where the fixture gives no verdict', () => {
    const { verdict } = poolOf({ one: cohortWinning(2, 4) })
    expect(verdict).toMatchObject({ keep: null, withheld: expect.stringMatching(/too few runs/u) })
  })

  it('weighs fixtures of different run counts alike', () => {
    // Shares of 7/9 and 15/25, whose mean is 31/45; by pairs they would be 22 of 34.
    const { verdict } = poolOf({ small: cohortWinning(3, 7), large: cohortWinning(5, 15) })
    expect(verdict.margin).toBeCloseTo((2 * 31) / 45 - 1, 12)
  })

  it('keeps on fixtures too small to tell alone', () => {
    const { verdict, fixtures } = poolOf({ one: cohortWinning(2, 4), two: cohortWinning(2, 4) })
    expect(fixtures.map((each) => each.verdict.keep)).toEqual([null, null])
    expect(verdict).toMatchObject({ margin: 1, p: expect.closeTo(1 / 36, 12), keep: true })
  })

  it('gives no verdict when even the pool’s perfect separation can’t reach alpha', () => {
    const { verdict } = poolOf({ one: cohortWinning(2, 4), two: cohortWinning(1, 1) })
    expect(verdict).toMatchObject({
      keep: null,
      withheld: expect.stringMatching(/too few runs.*one.*2.*two.*1.*0\.083/u),
    })
  })

  it('gives no verdict, naming the fixture, when one’s judgements could not be read', () => {
    const unread = changed(cohortWinning(6, 36), () => ({
      judgements: { readable: 10, total: 72 },
    }))
    const { verdict } = poolOf({ read: cohortWinning(6, 36), unread })
    expect(verdict).toMatchObject({
      keep: null,
      withheld: expect.stringMatching(/^unread: too few readable judgements/u),
    })
  })

  it('gives no verdict, naming the fixture, when the two were never judged in one', () => {
    const unjudged = changed(cohortWinning(6, 36), () => ({ winShares: {} }))
    const { verdict, fixtures } = poolOf({ judged: cohortWinning(6, 36), unjudged })
    expect(verdict).toMatchObject({ keep: null, withheld: expect.stringMatching(/^unjudged: /u) })
    expect(fixtures[1]?.score).toBeNull()
  })

  it.each([
    ['mine', 'none'],
    ['none', 'mine'],
  ])('gives no verdict when a fixture has no runs of %s in a cohort', (missing, present) => {
    const conditions = cohortWinning(6, 36)
    const half = conditions.filter(({ condition }) => condition === present)
    const { verdict, fixtures } = poolOf({ whole: conditions, half })
    expect(verdict).toMatchObject({ keep: null, withheld: `half has no runs of ${missing}` })
    expect(fixtures.map(({ fixture }) => fixture)).toEqual(['whole'])
  })

  it('pools each harness, model and effort apart, and says which fixture lacks one', () => {
    const conditions = cohortWinning(6, 36)
    const both = scorecardOf({ fixture: 'both', conditions })
    const other = scorecardOf({ fixture: 'both', conditions, cohort: { harness: 'codex' } })
    const pool = poolScorecards(
      [
        { ...both, cohorts: [...both.cohorts, ...other.cohorts] },
        scorecardOf({ fixture: 'claude-only', conditions }),
      ],
      'mine',
      RULE,
    )
    expect(pool.cohorts.map(({ harness, verdict }) => [harness, verdict.keep])).toEqual([
      ['claude', true],
      ['codex', null],
    ])
    expect(pool.cohorts[1]?.verdict).toMatchObject({
      withheld: 'claude-only has no runs of mine and none',
    })
  })

  it('holds the mean check pass rate against the baseline’s, each fixture alike', () => {
    const wins = cohortWinning(6, 36)
    const [level, behind, ahead] = [
      passing(wins, 1, 1),
      passing(wins, 0.9, 1),
      passing(wins, 1, 0.9),
    ]
    expect(poolOf({ level, behind }).verdict.keep).toBe(false)
    const { verdict, checkPassRates } = poolOf({ ahead, behind, unchecked: wins })
    expect(verdict.keep).toBe(true)
    expect(checkPassRates).toEqual([expect.closeTo(0.95), expect.closeTo(0.95)])
  })
})

describe('the fixtures that carry a pool', () => {
  it('names the one without which the rest are not the margin ahead', () => {
    const { verdict, carriedBy } = poolOf({
      strong: cohortWinning(6, 36),
      level: cohortWinning(6, 18),
    })
    expect(verdict.keep).toBe(true)
    expect(carriedBy).toEqual(['strong'])
  })

  it('names the one without which the rest would be kept', () => {
    const { verdict, carriedBy } = poolOf({
      good: cohortWinning(6, 33),
      fine: cohortWinning(6, 33),
      bad: cohortWinning(6, 0),
    })
    expect(verdict.keep).toBe(false)
    expect(carriedBy).toEqual(['bad'])
  })

  it('names none when every fixture says the same', () => {
    expect(poolOf({ a: cohortWinning(3, 9), b: cohortWinning(3, 9) }).carriedBy).toEqual([])
    expect(poolOf({ a: cohortWinning(3, 1), b: cohortWinning(3, 1) }).carriedBy).toEqual([])
  })

  it('names none when only the lost runs, not the scores, would undo the result', () => {
    const { verdict, carriedBy } = poolOf({ a: cohortWinning(2, 4), b: cohortWinning(2, 4) })
    expect(verdict.keep).toBe(true)
    expect(carriedBy).toEqual([])
  })
})
