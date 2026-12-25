import { describe, expect, it } from 'vitest'

import { type PairOutcome, splitVariance } from '../src/run-variance.ts'

/**
 * Reads outcomes from a compact form.
 *
 * @param text - Pairs such as `x>y` (x won) and `y=z` (tied), split by spaces.
 * @returns The outcomes.
 */
function outcomes(text: string): PairOutcome[] {
  return text.split(' ').map((pair) => {
    const [a = '', sign, b = ''] = pair
    return { a, b, points: sign === '>' ? 1 : sign === '<' ? 0 : 0.5 }
  })
}

describe('splitVariance', () => {
  // Less ½, x's row is (.5, .5), so the effects are 1/3, -1/6, -1/6: they fit every pair exactly,
  // and their variance is (1/9 + 1/36 + 1/36) / 2.
  it('puts it all on the runs when their effects explain every verdict', () => {
    const split = splitVariance(outcomes('x>y x>z y=z'))
    expect(split?.runs).toBeCloseTo(1 / 12, 12)
    expect(split?.rest).toBeCloseTo(0, 12)
  })

  // Each run wins one and loses one, so no run has an effect: the rest is 3 × ¼ on 1 degree of freedom.
  it('puts it all on the judgements, and none on the runs, when the verdicts go in a circle', () => {
    expect(splitVariance(outcomes('x>y y>z z>x'))).toEqual({ runs: 0, rest: 0.75 })
  })

  // Effects 3/8, 1/8, -1/8, -3/8. Neighbours (3 pairs) leave ¼, the ends (1 pair) -¼, the others 0:
  // rest = 4 × 1/16 on 3 = 1/12. Runs' mean square = 4 × 5/16 on 3 = 5/12, so (5/12 - 1/12) / 4.
  it('splits between the two when four runs are ranked', () => {
    const split = splitVariance(outcomes('p>q p>r p>s q>r q>s r>s'))
    expect(split?.runs).toBeCloseTo(1 / 12, 12)
    expect(split?.rest).toBeCloseTo(1 / 12, 12)
  })

  it('is the same whichever run of a pair was shown first', () => {
    const [one, other] = ['p>q p>r p>s q>r q>s r=s', 'q<p r<p p>s r<q s<q s=r'].map((text) =>
      splitVariance(outcomes(text)),
    )
    expect(other?.runs).toBeCloseTo(one?.runs ?? Number.NaN, 12)
    expect(other?.rest).toBeCloseTo(one?.rest ?? Number.NaN, 12)
  })

  it('gives none for fewer than three runs, which leave nothing to tell the two apart', () => {
    expect(splitVariance(outcomes('x>y'))).toBeNull()
    expect(splitVariance([])).toBeNull()
  })
})
