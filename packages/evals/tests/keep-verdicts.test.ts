import { describe, expect, it } from 'vitest'

import { type ConditionSummary, keepVerdicts, MIN_READABLE_SHARE } from '../src/scorecard.ts'

const RULE = { baseline: 'none', margin: 0.2 }

/** A condition's judgements, as in a cohort of 3 conditions of 3 runs. */
const JUDGEMENTS = 36

/** The most readable judgements a condition can have and still fall short. */
const SHORT = Math.ceil(JUDGEMENTS * MIN_READABLE_SHARE) - 1

/**
 * A condition's summary with the fields the keep rule reads.
 *
 * @param condition - The condition.
 * @param medianScore - Its median grader score.
 * @param checkPassRate - Its check pass rate.
 * @param readable - How many of its judgements gave a verdict; all by default.
 * @returns The summary.
 */
function summary(
  condition: string,
  medianScore: number | null,
  checkPassRate: number | null,
  readable = JUDGEMENTS,
): ConditionSummary {
  return {
    condition,
    runs: 3,
    words: 0,
    scores: [],
    medianScore,
    spread: 0,
    needsMoreRuns: false,
    checkPassRate,
    checks: [],
    medianTurns: 1,
    medianTokens: { input: 1, output: 1 },
    activationRate: null,
    judgements: { readable, total: JUDGEMENTS },
  }
}

describe('keepVerdicts', () => {
  it('keeps a skill that beats the baseline by the margin', () => {
    const [verdict] = keepVerdicts([summary('none', 0.3, 1), summary('mine', 0.7, 1)], RULE)
    expect(verdict).toMatchObject({ condition: 'mine', baseline: 'none', keep: true })
    expect(verdict?.margin).toBeCloseTo(0.4)
  })

  it('keeps a skill exactly the margin ahead, whatever float rounding makes of it', () => {
    const [verdict] = keepVerdicts([summary('none', 5 / 12, 1), summary('mine', 8 / 12, 1)], {
      baseline: 'none',
      margin: 0.25,
    })
    expect(verdict?.keep).toBe(true)
  })

  it('cuts a skill that beats the baseline by less than the margin', () => {
    const [verdict] = keepVerdicts([summary('none', 0.45, 1), summary('mine', 0.55, 1)], RULE)
    expect(verdict?.keep).toBe(false)
  })

  it('cuts a skill that fails checks the baseline passes, whatever the grader says', () => {
    const [verdict] = keepVerdicts([summary('none', 0, 1), summary('mine', 1, 0.5)], RULE)
    expect(verdict?.keep).toBe(false)
  })

  it('judges by the grader alone when the fixture has no checks', () => {
    const [verdict] = keepVerdicts([summary('none', 0, null), summary('mine', 1, null)], RULE)
    expect(verdict?.keep).toBe(true)
  })

  it('gives no verdict when the baseline went unscored', () => {
    const [verdict] = keepVerdicts([summary('none', null, 1, 0), summary('mine', 1, 1)], RULE)
    expect(verdict).toMatchObject({ margin: null, keep: null })
  })

  it('gives no verdict, naming the shortfall, when too few of a skill’s judgements are readable', () => {
    const [verdict] = keepVerdicts([summary('none', 0, 1), summary('mine', 1, 1, SHORT)], RULE)
    expect(verdict).toMatchObject({ keep: null, withheld: expect.stringContaining('mine') })
  })

  it('gives no verdict when too few of the baseline’s judgements are readable', () => {
    const [verdict] = keepVerdicts([summary('none', 0, 1, SHORT), summary('mine', 1, 1)], RULE)
    expect(verdict).toMatchObject({ keep: null, withheld: expect.stringContaining('none') })
  })

  it('judges a skill when a few of its judgements are unreadable', () => {
    const [verdict] = keepVerdicts([summary('none', 0, 1), summary('mine', 1, 1, SHORT + 1)], RULE)
    expect(verdict?.keep).toBe(true)
  })

  it('gives no verdict when the baseline did not run', () => {
    expect(keepVerdicts([summary('mine', 1, 1)], RULE)).toEqual([])
  })
})
