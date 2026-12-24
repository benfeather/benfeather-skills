import { describe, expect, it } from 'vitest'

import { judgedCohort } from './checked-cohort.ts'

describe('summarise', () => {
  it('counts a condition’s wins against each other condition apart', () => {
    const [none, mine, theirs] = judgedCohort(['none', 'mine', 'theirs'], (a, b) => {
      const pair = new Set([a.condition, b.condition])
      if (!pair.has('mine')) return 'tie'
      const winner = pair.has('none') ? 'mine' : 'theirs'
      return a.condition === winner ? 'A' : 'B'
    })
    expect(none?.winShares).toEqual({ mine: 0, theirs: 0.5 })
    expect(mine?.winShares).toEqual({ none: 1, theirs: 0 })
    expect(theirs?.winShares).toEqual({ none: 0.5, mine: 1 })
  })

  it('leaves out a condition none of whose verdicts against it could be read', () => {
    const [none] = judgedCohort(['none', 'mine', 'theirs'], (a, b) =>
      [a.condition, b.condition].includes('mine') ? null : 'tie',
    )
    expect(none?.winShares).toEqual({ theirs: 0.5 })
  })
})
