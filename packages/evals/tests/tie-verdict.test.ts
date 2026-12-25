import { describe, expect, it } from 'vitest'

import { permutationP } from '../src/permutation-test.ts'
import { type ConditionSummary, tieVerdict } from '../src/scorecard.ts'

const RULE = { baseline: 'none', margin: 0.25, tie: ['rewritten', 'current'] } as const

/** Runs per condition. */
const RUNS = 6

/** A condition as the tie rule reads it: its check pass rate, words and runs. */
type Standing = Pick<ConditionSummary, 'checkPassRate' | 'words'> & { readonly runs?: number }

/**
 * A condition's summary.
 *
 * @param condition - The condition.
 * @param standing - The fields the tie rule reads.
 * @param winShares - Its share of wins against the other.
 * @param readable - How many of its 10 judgements gave a verdict.
 * @returns The summary.
 */
function summary(
  condition: string,
  standing: Standing,
  winShares: ConditionSummary['winShares'],
  readable = 10,
): ConditionSummary {
  return {
    condition,
    runs: RUNS,
    scores: [],
    meanScore: null,
    spread: 0,
    winShares,
    checks: [],
    medianTurns: 1,
    medianTokens: { input: 1, output: 1 },
    medianCostUsd: null,
    medianProductWords: null,
    activationRate: null,
    unknownActivations: 0,
    reach: null,
    judgements: { readable, total: 10 },
    ...standing,
  }
}

/**
 * Settles the rewrite against the current text.
 *
 * @param rewritten - The rewrite's standing.
 * @param current - The current text's.
 * @param wins - The rewrite's share of wins against the current text.
 * @param readable - How many of the current text's 10 judgements gave a verdict.
 * @returns The verdict.
 */
function settle(rewritten: Standing, current: Standing, wins = 0.5, readable = 10) {
  return tieVerdict(
    [
      summary('current', current, { rewritten: 1 - wins }, readable),
      summary('rewritten', rewritten, { current: wins }),
    ],
    RULE,
  )
}

const LONG = { checkPassRate: 1, words: 900 }

const SHORT = { checkPassRate: 1, words: 500 }

describe('tieVerdict', () => {
  it('gives the pair to the shorter when neither is ahead by more than chance', () => {
    expect(settle(SHORT, LONG, 0.3)).toMatchObject({ winner: 'rewritten', by: 'words' })
    expect(settle(LONG, SHORT, 0.7)).toMatchObject({ winner: 'current', by: 'words' })
  })

  it('gives the pair to the one ahead by more than chance, though it is longer', () => {
    expect(settle(LONG, SHORT, 0.9)).toMatchObject({ winner: 'rewritten', by: 'score' })
    expect(settle(SHORT, LONG, 0.1)).toMatchObject({ winner: 'current', by: 'score' })
  })

  it('gives p for the one ahead, whichever it is', () => {
    const p = permutationP(0.9 * RUNS * RUNS, [RUNS, RUNS])
    expect(settle(LONG, SHORT, 0.9)).toMatchObject({ p: expect.closeTo(p) })
    expect(settle(LONG, SHORT, 0.1)).toMatchObject({ p: expect.closeTo(p) })
  })

  it('gives the pair to the shorter when the other is ahead by less than the margin', () => {
    const pair = [
      summary('current', SHORT, { rewritten: 0.1 }),
      summary('rewritten', LONG, { current: 0.9 }),
    ]
    expect(tieVerdict(pair, { ...RULE, margin: 0.85 })).toMatchObject({
      winner: 'current',
      by: 'words',
    })
  })

  it('gives no winner when the pair has too few runs for either to beat chance', () => {
    const two = { runs: 2 }
    expect(settle({ ...SHORT, ...two }, { ...LONG, ...two }, 1)).toMatchObject({
      winner: null,
      withheld: expect.stringContaining('too few runs'),
    })
  })

  it('refuses the pair to a lower check rate, however it scores', () => {
    const failing = { ...SHORT, checkPassRate: 0.5 }
    expect(settle(failing, LONG)).toMatchObject({ winner: 'current', by: 'checks' })
    expect(settle(failing, LONG, 1)).toMatchObject({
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

  it('gives no winner at equal words when neither is ahead', () => {
    expect(settle({ ...SHORT, words: LONG.words }, LONG)).toMatchObject({ winner: null })
  })

  it('gives no winner, naming the condition, when neither is ahead and its words are unknown', () => {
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
    expect(settle(SHORT, LONG, 0.5, 5)).toMatchObject({
      winner: null,
      withheld: expect.stringContaining('current'),
    })
  })

  it('gives no verdict when the rule names no pair, or one of it did not run', () => {
    const ran = [
      summary('current', LONG, { rewritten: 0.5 }),
      summary('rewritten', SHORT, { current: 0.5 }),
    ]
    expect(tieVerdict(ran, { baseline: 'none', margin: 0.25 })).toBeNull()
    expect(tieVerdict(ran.slice(0, 1), RULE)).toBeNull()
    expect(tieVerdict(ran.slice(1), RULE)).toBeNull()
  })
})
