import { describe, expect, it } from 'vitest'

import { fisherP } from '../src/fisher-test.ts'

describe('fisherP', () => {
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
