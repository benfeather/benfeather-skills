import { describe, expect, it } from 'vitest'

import { DEFAULT_ALPHA } from '../src/keep-rule.ts'
import { keepVerdicts } from '../src/scorecard.ts'
import { judgedCohort } from './checked-cohort.ts'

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

/**
 * Finds how often the rule keeps a skill that changes nothing, under a grader that ranks runs
 * consistently: every labelling of the ranked runs is then equally likely, so each is judged once.
 *
 * @param runs - How many runs each condition has.
 * @returns The share of labellings that keep the skill.
 */
function falseKeepRate(runs: number): number {
  const all = labellings(runs)
  const kept = all.filter((conditions) => {
    const summaries = judgedCohort(conditions, (a, b) => (a.place > b.place ? 'A' : 'B'))
    return keepVerdicts(summaries, RULE)[0]?.keep === true
  })
  return kept.length / all.length
}

describe('the keep rule, on a skill that changes nothing', () => {
  it.each([3, 4, 5, 6])(
    'keeps it no more often than alpha at %i runs each, though the grader ranks consistently',
    (runs) => {
      const rate = falseKeepRate(runs)
      expect(rate).toBeGreaterThan(0)
      expect(rate).toBeLessThanOrEqual(DEFAULT_ALPHA)
    },
  )
})
