import { describe, expect, it } from 'vitest'

import { fewestRuns, lowestP, permutationP, pooledP } from '../src/permutation-test.ts'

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

describe('pooledP', () => {
  // By how many of its pairs the first group wins, the 20 relabellings of three runs each fall
  // 1, 1, 2, 3, 3, 3, 3, 2, 1, 1 from none to nine, and the 6 of two runs each 1, 1, 2, 1, 1.
  it.each([
    [
      'perfect separation in both',
      [
        [9, 3],
        [9, 3],
      ],
      1 / 400,
    ],
    [
      'one pair lost in one of them',
      [
        [9, 3],
        [8, 3],
      ],
      3 / 400,
    ],
    [
      'a loss in one that a win in the other makes up for',
      [
        [9, 3],
        [0, 3],
      ],
      224 / 400,
    ],
    [
      'groups too small to tell alone',
      [
        [4, 2],
        [4, 2],
        [4, 2],
      ],
      1 / 216,
    ],
    // Shares of 9 and of 4 pairs sum to at least 1 + 3/4 as 9, 8 or 7 with 4, or 9 with 3.
    [
      'fixtures of different sizes, by share and not by pairs',
      [
        [9, 3],
        [3, 2],
      ],
      5 / 120,
    ],
  ] as const)('relabels within each fixture alone: %s', (_, contests, p) => {
    const each = contests.map(([wins, runs]) => ({ wins, runs: [runs, runs] as const }))
    expect(pooledP(each)).toBeCloseTo(p, 12)
    expect(pooledP(each.toReversed())).toBeCloseTo(p, 12)
  })

  it('is one fixture’s own p when it is alone', () => {
    expect(pooledP([{ wins: 21.25, runs: [6, 5] }])).toBe(permutationP(21.25, [6, 5]))
  })

  it('reaches 1 in as many relabellings as there are, whatever the sizes', () => {
    const sizes = [3, 4, 5, 6, 7].map((runs) => ({
      wins: runs * runs,
      runs: [runs, runs] as const,
    }))
    const relabellings = 20 * 70 * 252 * 924 * 3432
    expect(pooledP(sizes) * relabellings).toBeCloseTo(1, 6)
  })
})
