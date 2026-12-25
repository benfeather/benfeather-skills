import { describe, expect, it } from 'vitest'

import { roundRobin } from '../src/pair-order.ts'

/**
 * Names runs in the order they started.
 *
 * @param count - How many.
 * @returns The runs.
 */
function runs(count: number): { readonly id: string }[] {
  return Array.from({ length: count }, (_, place) => ({ id: `run-${place}` }))
}

/**
 * Lists pairs by their runs' ids, in the order shown.
 *
 * @param count - How many runs.
 * @returns The pairs.
 */
function pairs(count: number): string[] {
  return roundRobin(runs(count)).map(([a, b]) => `${a.id} ${b.id}`)
}

describe.each([3, 4, 6, 7])('a round robin of %i runs', (count) => {
  it('pairs every two runs once', () => {
    const unordered = pairs(count).map((pair) => pair.split(' ').toSorted().join(' '))
    expect(unordered).toHaveLength((count * (count - 1)) / 2)
    expect(new Set(unordered).size).toBe(unordered.length)
  })

  it('shows each run as change A as often as change B, to within one', () => {
    for (const run of runs(count)) {
      const asA = pairs(count).filter((pair) => pair.startsWith(`${run.id} `)).length
      expect(Math.abs(asA - (count - 1 - asA))).toBeLessThanOrEqual(1)
    }
  })

  it('keeps its sides when another run joins', () => {
    expect(pairs(count + 1)).toEqual(expect.arrayContaining(pairs(count)))
  })
})
