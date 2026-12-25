import { describe, expect, it } from 'vitest'

import { DEFAULT_ALPHA } from '../src/keep-rule.ts'
import { poolScorecards } from '../src/pool.ts'
import { keepVerdicts } from '../src/scorecard.ts'
import type { Better } from '../src/judge.ts'
import type { Orders } from '../src/pair-order.ts'
import { judgedCohort, type PlacedRun } from './checked-cohort.ts'
import { scorecardOf } from './pooling.ts'

const RULE = { baseline: 'none', margin: 0.25 }

/**
 * Lists every way chance can label ranked runs, half of them the skill's.
 *
 * @param runs - How many runs each condition has.
 * @returns Each labelling: the runs' conditions, worst run first.
 */
function labellings(runs: number): string[][] {
  return Array.from({ length: 2 ** (2 * runs) }, (_, mask) =>
    Array.from({ length: 2 * runs }, (__, place) => ((mask >> place) & 1 ? 'useless' : 'none')),
  ).filter((conditions) => conditions.filter((each) => each === 'useless').length === runs)
}

/** Which of two runs a grader finds better, by their ranks. */
type Taste = (a: PlacedRun, b: PlacedRun) => Better

/**
 * Ranks runs consistently, whichever is shown first.
 *
 * @param a - The run shown as change A.
 * @param b - The run shown as change B.
 * @returns The better-ranked one.
 */
function consistent(a: PlacedRun, b: PlacedRun): Better {
  return a.place > b.place ? 'A' : 'B'
}

/**
 * Ranks runs, but takes change A of two that are at most two ranks apart.
 *
 * @param a - The run shown as change A.
 * @param b - The run shown as change B.
 * @returns The one it takes.
 */
function prefersFirst(a: PlacedRun, b: PlacedRun): Better {
  return Math.abs(a.place - b.place) <= 2 ? 'A' : consistent(a, b)
}

/**
 * Finds how often the rule keeps a skill that changes nothing, under a grader whose verdicts
 * rest on the runs' ranks: every labelling of the ranked runs is then equally likely, so each is
 * judged once.
 *
 * @param runs - How many runs each condition has.
 * @param taste - The grader.
 * @param orders - How many orders each pair is judged in.
 * @returns The share of labellings that keep the skill.
 */
function falseKeepRate(runs: number, taste: Taste, orders: Orders): number {
  const all = labellings(runs)
  const kept = all.filter((conditions) => {
    const summaries = judgedCohort(conditions, taste, orders)
    return keepVerdicts(summaries, RULE)[0]?.keep === true
  })
  return kept.length / all.length
}

describe('the keep rule, on a skill that changes nothing', () => {
  it.each([3, 4, 5, 6])(
    'keeps it no more often than alpha at %i runs each, though the grader ranks consistently',
    (runs) => {
      const rate = falseKeepRate(runs, consistent, 'both')
      expect(rate).toBeGreaterThan(0)
      expect(rate).toBeLessThanOrEqual(DEFAULT_ALPHA)
    },
  )

  it.each([3, 4, 5, 6])(
    'keeps it as often from one order of each pair as from both at %i runs each, when the order moves no verdict',
    (runs) => {
      expect(falseKeepRate(runs, consistent, 'one')).toBe(falseKeepRate(runs, consistent, 'both'))
    },
  )

  it.each([3, 4, 5, 6])(
    'keeps it no more often than alpha from one order at %i runs each, though the grader prefers change A of close runs',
    (runs) => {
      expect(falseKeepRate(runs, prefersFirst, 'one')).toBeLessThanOrEqual(DEFAULT_ALPHA)
    },
  )

  it('keeps it no more often than alpha pooled over two fixtures of unlike sizes', () => {
    const [threes, fours] = [3, 4].map((runs) =>
      labellings(runs).map((conditions) =>
        scorecardOf({ fixture: String(runs), conditions: judgedCohort(conditions, consistent) }),
      ),
    )
    const verdicts = (threes ?? []).flatMap((three) =>
      (fours ?? []).map(
        (four) => poolScorecards([three, four], 'useless', RULE).cohorts[0]?.verdict,
      ),
    )
    const rate = verdicts.filter((verdict) => verdict?.keep === true).length / verdicts.length
    expect(rate).toBeGreaterThan(0)
    expect(rate).toBeLessThanOrEqual(DEFAULT_ALPHA)
  })
})
