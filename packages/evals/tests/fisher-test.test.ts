import { describe, expect, it } from 'vitest'

import { type Occurrences, stratifiedFisherP } from '../src/fisher-test.ts'

/**
 * Fisher's exact test on two groups, a single stratum.
 *
 * @param one - A group's occurrences.
 * @param other - The other's.
 * @returns The p-value.
 */
function fisherP(one: Occurrences, other: Occurrences): number {
  return stratifiedFisherP([[one, other]])
}

describe('stratifiedFisherP on one stratum', () => {
  it.each([
    ['Fisher’s tea tasting', [3, 4], [1, 4], 34 / 70],
    ['a table with unequal groups', [8, 10], [1, 6], 280 / 8008],
    ['six of thirty against none', [6, 30], [0, 30], (2 * 593_775) / 50_063_860],
    ['every run against none, at three each', [3, 3], [0, 3], 2 / 20],
    ['the same share on both sides', [2, 5], [2, 5], 1],
    ['nothing happened on either side', [0, 6], [0, 6], 1],
    ['a side with no runs', [0, 0], [2, 3], 1],
  ] as const)('matches the known value for %s', (_, one, other, p) => {
    expect(fisherP(one, other)).toBeCloseTo(p, 12)
    expect(fisherP(other, one)).toBeCloseTo(p, 12)
  })

  it('stays a number where the ways to deal the runs outgrow one', () => {
    expect(fisherP([300, 600], [300, 600])).toBe(1)
  })
})

describe('stratifiedFisherP over several', () => {
  // Three of six runs dealt to two groups of three fall 1, 9, 9, 1 of 20 ways, by the first's
  // share. Two such fixtures' sums fall 1, 18, 99, 164, 99, 18, 1 of 400.
  it.each([
    [
      'every run against none, twice',
      [
        [
          [3, 3],
          [0, 3],
        ],
        [
          [3, 3],
          [0, 3],
        ],
      ],
      2 / 400,
    ],
    [
      'two of three against one, twice',
      [
        [
          [2, 3],
          [1, 3],
        ],
        [
          [2, 3],
          [1, 3],
        ],
      ],
      236 / 400,
    ],
    [
      'one fixture undoing the other',
      [
        [
          [3, 3],
          [0, 3],
        ],
        [
          [0, 3],
          [3, 3],
        ],
      ],
      1,
    ],
    // Alone, 1 of 2 against 0 of 1 falls 1 and 2 of 3 ways: the sums fall 1, 11, 27, 19, 2 of 60.
    [
      'fixtures of different sizes',
      [
        [
          [3, 3],
          [0, 3],
        ],
        [
          [1, 2],
          [0, 1],
        ],
      ],
      3 / 60,
    ],
    [
      'a fixture where nothing happened',
      [
        [
          [3, 3],
          [0, 3],
        ],
        [
          [0, 5],
          [0, 4],
        ],
      ],
      2 / 20,
    ],
  ] as const)('matches the hand-worked value for %s', (_, strata, p) => {
    expect(stratifiedFisherP(strata)).toBeCloseTo(p, 12)
    expect(stratifiedFisherP(strata.map(([one, other]) => [other, one]))).toBeCloseTo(p, 12)
  })

  it('finds no difference where the fixtures alone differ', () => {
    // Pooled as one table this is 9 of 12 against 3 of 12.
    const strata = [
      [
        [9, 9],
        [3, 3],
      ],
      [
        [0, 3],
        [0, 9],
      ],
    ] as const
    expect(stratifiedFisherP(strata)).toBe(1)
    expect(fisherP([9, 12], [3, 12])).toBeLessThan(0.05)
  })
})
