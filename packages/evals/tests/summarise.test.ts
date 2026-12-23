import { describe, expect, it } from 'vitest'

import { type Judgement, MAX_SPREAD, RUNS_PAST_MAX_SPREAD, summarise } from '../src/scorecard.ts'

/**
 * Summarises a condition whose first run lost every judgement and whose others won a share.
 *
 * @param runs - How many runs it has.
 * @param wins - How many of their 10 judgements each other run won; the spread, in tenths.
 * @returns The condition's summary.
 */
function spreadOver(runs: number, wins: number) {
  const mine = Array.from({ length: runs }, (_, index) => `mine-${index}`)
  const judgements = mine.flatMap((a, index) =>
    Array.from({ length: 10 }, (_, turn): Judgement => {
      const better = index > 0 && turn < wins ? 'A' : 'B'
      return { a, b: 'baseline', input: '', better, reason: 'recorded' }
    }),
  )
  const checked = [...mine, 'baseline'].map((id) => ({
    run: {
      id,
      dir: id,
      record: {
        condition: id === 'baseline' ? 'none' : 'mine',
        skills: [],
        harness: 'fake',
        model: 'fake-standard',
        effort: 'medium',
        startedAt: '2026-12-07T00:00:00.000Z',
        turns: 1,
        tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      },
      activations: 0,
      diff: '',
    },
    checks: [],
  }))
  return summarise(checked, judgements)[0]!
}

describe('summarise', () => {
  it('flags a condition whose spread passes the limit, until it has the runs that asks for', () => {
    const wide = Math.floor(MAX_SPREAD * 10) + 1
    expect(spreadOver(3, wide).needsMoreRuns).toBe(true)
    expect(spreadOver(RUNS_PAST_MAX_SPREAD, wide).needsMoreRuns).toBe(false)
  })

  it('flags no condition whose spread is within the limit', () => {
    expect(spreadOver(3, Math.floor(MAX_SPREAD * 10)).needsMoreRuns).toBe(false)
  })
})
