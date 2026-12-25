import { describe, expect, it } from 'vitest'

import { fewestRuns, lowestP, permutationP } from '../src/permutation-test.ts'

describe('permutationP', () => {
  it.each([
    ['perfect separation at three runs each', 9, [3, 3], 1 / 20],
    ['one pair lost at three runs each', 8, [3, 3], 2 / 20],
    ['two pairs lost at three runs each', 7, [3, 3], 4 / 20],
    ['perfect separation at two runs each', 4, [2, 2], 1 / 6],
    ['groups of different sizes', 6, [3, 2], 1 / 10],
    ['no win at all', 0, [3, 3], 1],
  ] as const)('counts the relabellings that win as much: %s', (_, wins, runs, p) => {
    expect(permutationP(wins, runs)).toBeCloseTo(p, 12)
  })

  it('counts a half win, from a tied pair, only with the relabellings that win more', () => {
    expect(permutationP(8.5, [3, 3])).toBe(permutationP(9, [3, 3]))
  })

  it('counts a win total that float rounding left a hair short', () => {
    expect(permutationP(9 - 1e-12, [3, 3])).toBe(permutationP(9, [3, 3]))
  })

  it('counts every one of the 12,870 relabellings of eight runs each', () => {
    expect(permutationP(64, [8, 8])).toBeCloseTo(1 / 12_870, 12)
  })
})

describe('lowestP', () => {
  it('is what perfect separation gives', () => {
    expect(lowestP([3, 3])).toBe(permutationP(9, [3, 3]))
    expect(lowestP([2, 2])).toBe(permutationP(4, [2, 2]))
  })
})

describe('fewestRuns', () => {
  it('is the smallest size whose perfect separation reaches alpha', () => {
    // Perfect separation is 1 in 20 at 3 runs each and 1 in 70 at 4.
    expect(fewestRuns(1 / 20)).toBe(3)
    expect(fewestRuns(1 / 21)).toBe(4)
    expect(fewestRuns(1)).toBe(1)
  })
})
