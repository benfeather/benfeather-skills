import { describe, expect, it } from 'vitest'

import type { ConditionCount, CountComparison } from '../src/compare-counts.ts'
import { poolCounts } from '../src/pool-counts.ts'

/** The behaviour counted unless a test names another. */
const STRAYED = { name: 'strayed', better: 'fewer' } as const

/**
 * One fixture's count of a behaviour in the runs of `mine` and `none`.
 *
 * @param mine - How many of the skill's runs did it, of how many, and how many can't tell.
 * @param none - The same of the baseline's.
 * @param named - The count's name and which way is better.
 * @returns The comparison, as the fixture's scorecard holds it.
 */
function counted(
  mine: readonly [number, number, number?],
  none: readonly [number, number, number?],
  named: Pick<CountComparison, 'name' | 'better'> = STRAYED,
): CountComparison {
  const total = (
    condition: string,
    [happened, runs, unknown = 0]: readonly [number, number, number?],
  ): ConditionCount => ({ condition, happened, runs, unknown })
  return { ...named, pair: [total('mine', mine), total('none', none)], ahead: null, p: 1 }
}

describe('poolCounts', () => {
  it('adds a behaviour’s runs up, and tests it within each fixture', () => {
    const pooled = poolCounts([
      { fixture: 'one', counts: [counted([0, 3], [3, 3])] },
      { fixture: 'two', counts: [counted([0, 3, 1], [3, 3])] },
    ])
    expect(pooled).toEqual([
      {
        name: 'strayed',
        better: 'fewer',
        fixtures: ['one', 'two'],
        pair: [
          { condition: 'mine', happened: 0, runs: 6, unknown: 1 },
          { condition: 'none', happened: 6, runs: 6, unknown: 0 },
        ],
        ahead: 'mine',
        // Each fixture's three of six fall 1, 9, 9, 1 of 20 ways: both extremes, 2 of 400.
        p: 2 / 400,
      },
    ])
  })

  it('puts nobody ahead on a difference that lies between the fixtures', () => {
    // 9 of 12 against 3 of 12, all of it from which fixture has more runs of which condition.
    const [pooled] = poolCounts([
      { fixture: 'always', counts: [counted([9, 9], [3, 3])] },
      { fixture: 'never', counts: [counted([0, 3], [0, 9])] },
    ])
    expect(pooled).toMatchObject({ ahead: null, p: 1 })
  })

  it('names the fixtures that count a behaviour, when not all do', () => {
    const verified = { name: 'verified', better: 'more' } as const
    const pooled = poolCounts([
      { fixture: 'one', counts: [counted([1, 3], [2, 3])] },
      { fixture: 'two', counts: [counted([1, 3], [2, 3]), counted([3, 3], [0, 3], verified)] },
    ])
    expect(pooled.map(({ name, fixtures, ahead }) => [name, fixtures, ahead])).toEqual([
      ['strayed', ['one', 'two'], 'mine'],
      ['verified', ['two'], 'mine'],
    ])
  })

  it('keeps apart counts of one name that hold opposite ways better', () => {
    const pooled = poolCounts([
      { fixture: 'one', counts: [counted([1, 3], [0, 3])] },
      { fixture: 'two', counts: [counted([1, 3], [0, 3], { name: 'strayed', better: 'more' })] },
    ])
    expect(pooled.map(({ better, ahead }) => [better, ahead])).toEqual([
      ['fewer', 'none'],
      ['more', 'mine'],
    ])
  })

  it('leaves out of the lead a fixture where no run can tell', () => {
    const [pooled] = poolCounts([
      { fixture: 'mute', counts: [counted([0, 0, 3], [0, 0, 3])] },
      { fixture: 'clear', counts: [counted([0, 3], [3, 3])] },
    ])
    expect(pooled).toMatchObject({ ahead: 'mine', p: 2 / 20 })
  })
})
