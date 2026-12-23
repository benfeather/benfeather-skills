import { describe, expect, it } from 'vitest'

import { type ConditionSummary, tieVerdict } from '../src/scorecard.ts'

const RULE = { baseline: 'none', margin: 0.25, tie: ['rewritten', 'current'] } as const

/** A condition as the tie rule reads it: its median score, check pass rate and words. */
type Standing = Pick<ConditionSummary, 'medianScore' | 'checkPassRate' | 'words'>

/**
 * A condition's summary.
 *
 * @param condition - The condition.
 * @param standing - The fields the tie rule reads.
 * @param readable - How many of its 10 judgements gave a verdict.
 * @returns The summary.
 */
function summary(condition: string, standing: Standing, readable = 10): ConditionSummary {
  return {
    condition,
    runs: 3,
    scores: [],
    spread: 0,
    needsMoreRuns: false,
    checks: [],
    medianTurns: 1,
    medianTokens: { input: 1, output: 1 },
    activationRate: null,
    judgements: { readable, total: 10 },
    ...standing,
  }
}

/**
 * Settles the rewrite against the current text.
 *
 * @param rewritten - The rewrite's standing.
 * @param current - The current text's.
 * @returns The verdict.
 */
function settle(rewritten: Standing, current: Standing) {
  return tieVerdict([summary('current', current), summary('rewritten', rewritten)], RULE)
}

const LONG = { medianScore: 0.6, checkPassRate: 1, words: 900 }

const SHORT = { medianScore: 0.45, checkPassRate: 1, words: 500 }

describe('tieVerdict', () => {
  it('gives the pair to the shorter within the margin, though it scores lower', () => {
    expect(settle(SHORT, LONG)).toMatchObject({ winner: 'rewritten', by: 'words' })
    expect(settle(LONG, SHORT)).toMatchObject({ winner: 'current', by: 'words' })
  })

  it('gives the pair to the higher score past the margin, though it is longer', () => {
    const behind = { ...SHORT, medianScore: 0.2 }
    expect(settle(LONG, behind)).toMatchObject({ winner: 'rewritten', by: 'score' })
    expect(settle(behind, LONG)).toMatchObject({ winner: 'current', by: 'score' })
  })

  it('counts exactly the margin as past it, whatever float rounding makes of it', () => {
    const ahead = { ...LONG, medianScore: 8 / 12 }
    const behind = { ...SHORT, medianScore: 5 / 12 }
    expect(settle(ahead, behind)).toMatchObject({ winner: 'rewritten', by: 'score' })
    expect(settle(behind, ahead)).toMatchObject({ winner: 'current', by: 'score' })
  })

  it('refuses the pair to a lower check rate, within the margin or past it', () => {
    const failing = { ...SHORT, checkPassRate: 0.5 }
    expect(settle(failing, LONG)).toMatchObject({ winner: 'current', by: 'checks' })
    expect(settle({ ...failing, medianScore: 1 }, LONG)).toMatchObject({
      winner: 'current',
      by: 'checks',
    })
    expect(settle(LONG, failing)).toMatchObject({ winner: 'rewritten', by: 'checks' })
  })

  it('settles by score and words alone when the fixture has no checks', () => {
    const unchecked = { checkPassRate: null }
    expect(settle({ ...SHORT, ...unchecked }, { ...LONG, ...unchecked })).toMatchObject({
      winner: 'rewritten',
      by: 'words',
    })
  })

  it('gives no winner within the margin at equal words', () => {
    expect(settle({ ...SHORT, words: LONG.words }, LONG)).toMatchObject({ winner: null })
  })

  it('gives no winner within the margin, naming the condition, when its words are unknown', () => {
    expect(settle(SHORT, { ...LONG, words: null })).toMatchObject({
      winner: null,
      withheld: expect.stringContaining('current'),
    })
    expect(settle({ ...SHORT, words: null }, LONG)).toMatchObject({
      winner: null,
      withheld: expect.stringContaining('rewritten'),
    })
  })

  it('gives no winner when too few of either’s judgements are readable', () => {
    const verdict = tieVerdict([summary('current', LONG, 5), summary('rewritten', SHORT)], RULE)
    expect(verdict).toMatchObject({ winner: null, withheld: expect.stringContaining('current') })
  })

  it('gives no verdict when the rule names no pair, or one of it did not run', () => {
    const ran = [summary('current', LONG), summary('rewritten', SHORT)]
    expect(tieVerdict(ran, { baseline: 'none', margin: 0.25 })).toBeNull()
    expect(tieVerdict(ran.slice(0, 1), RULE)).toBeNull()
    expect(tieVerdict(ran.slice(1), RULE)).toBeNull()
  })
})
