import { describe, expect, it } from 'vitest'

import type { BehaviourCount } from '../src/behaviour-count.ts'
import { compareCounts, type CountedOutcome } from '../src/compare-counts.ts'
import { countSection } from '../src/format-counts.ts'

const PROVED = { name: 'proved it', better: 'more', ranCommand: 'check' } as const

/**
 * Runs of a condition, each with what the count found.
 *
 * @param condition - The condition.
 * @param found - Whether each run did it.
 * @returns The runs.
 */
function runsOf(condition: string, found: readonly (boolean | null)[]): CountedOutcome[] {
  return found.map((happened) => ({ condition, counts: [{ name: PROVED.name, happened }] }))
}

/**
 * Compares two conditions on one count, as the scorecard shows it.
 *
 * @param count - The count.
 * @param outcomes - The runs.
 * @returns The comparison's condition ahead and its line.
 */
function shown(
  count: BehaviourCount,
  outcomes: readonly CountedOutcome[],
): { ahead: string | null | undefined; text: string } {
  const counts = compareCounts([count], outcomes, 'none')
  return { ahead: counts[0]?.ahead, text: countSection(counts) }
}

describe('compareCounts', () => {
  const outcomes = [...runsOf('none', [true, false, false]), ...runsOf('mine', [true, true, true])]

  it('puts ahead the condition the count’s good direction favours', () => {
    expect(shown(PROVED, outcomes)).toEqual({
      ahead: 'mine',
      text: expect.stringMatching(
        /mine against none: 3 of 3 against 1 of 3 .*mine\*\* did better/u,
      ),
    })
    expect(shown({ ...PROVED, better: 'fewer' }, outcomes).ahead).toBe('none')
  })

  it('goes by the share of runs, not their number', () => {
    const uneven = [...runsOf('none', [true, true, false, false]), ...runsOf('mine', [true])]
    expect(shown(PROVED, uneven).ahead).toBe('mine')
  })

  it('puts nobody ahead at equal shares', () => {
    const level = [...runsOf('none', [true, false]), ...runsOf('mine', [true, false])]
    expect(shown(PROVED, level)).toEqual({ ahead: null, text: expect.stringContaining('level') })
  })

  it('leaves out runs that can’t tell, and says how many', () => {
    const unsure = [...runsOf('none', [false, false]), ...runsOf('mine', [true, null, null])]
    expect(shown(PROVED, unsure).text).toContain('1 of 1 (2 unknown) against 0 of 2')
    const silent = [...runsOf('none', [false]), ...runsOf('mine', [null])]
    expect(shown(PROVED, silent).ahead).toBeNull()
  })

  it('compares every two conditions, the baseline second', () => {
    const three = [...outcomes, ...runsOf('theirs', [false])]
    const pairs = compareCounts([PROVED], three, 'none').map(({ pair }) =>
      pair.map(({ condition }) => condition),
    )
    expect(pairs).toEqual([
      ['mine', 'theirs'],
      ['mine', 'none'],
      ['theirs', 'none'],
    ])
  })
})
