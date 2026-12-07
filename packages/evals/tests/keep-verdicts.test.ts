import { describe, expect, it } from 'vitest'

import { type ConditionSummary, keepVerdicts } from '../src/scorecard.ts'

const RULE = { baseline: 'none', margin: 0.2 }

/**
 * A condition's summary with the fields the keep rule reads.
 *
 * @param condition - The condition.
 * @param medianScore - Its median grader score.
 * @param checkPassRate - Its check pass rate.
 * @returns The summary.
 */
function summary(
  condition: string,
  medianScore: number | null,
  checkPassRate: number | null,
): ConditionSummary {
  return {
    condition,
    runs: 3,
    scores: [],
    medianScore,
    spread: 0,
    checkPassRate,
    checks: [],
    medianTurns: 1,
    medianTokens: { input: 1, output: 1 },
    activationRate: null,
  }
}

describe('keepVerdicts', () => {
  it('keeps a skill that beats the baseline by the margin', () => {
    const [verdict] = keepVerdicts([summary('none', 0.3, 1), summary('mine', 0.7, 1)], RULE)
    expect(verdict).toMatchObject({ condition: 'mine', baseline: 'none', keep: true })
    expect(verdict?.margin).toBeCloseTo(0.4)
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

  it('cuts a skill when the baseline went unscored', () => {
    const [verdict] = keepVerdicts([summary('none', null, 1), summary('mine', 1, 1)], RULE)
    expect(verdict).toMatchObject({ margin: null, keep: false })
  })

  it('gives no verdict when the baseline did not run', () => {
    expect(keepVerdicts([summary('mine', 1, 1)], RULE)).toEqual([])
  })
})
