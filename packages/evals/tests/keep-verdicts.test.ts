import { describe, expect, it } from 'vitest'

import { DEFAULT_ALPHA, type KeepRule } from '../src/keep-rule.ts'
import { type ConditionSummary, keepVerdicts, MIN_READABLE_SHARE } from '../src/scorecard.ts'

const RULE = { baseline: 'none', margin: 0.25 }

/** Runs per condition: enough for a clear win to be no accident, and a narrow one not. */
const RUNS = 6

/** A condition's judgements against one other. */
const JUDGEMENTS = 2 * RUNS * RUNS

/** The most readable judgements a condition can have and still fall short. */
const SHORT = Math.ceil(JUDGEMENTS * MIN_READABLE_SHARE) - 1

/** What the keep rule reads of a skill's condition, every judgement readable and check passed by default. */
interface Standing {
  /** Its share of wins against the baseline; absent when no verdict could be read. */
  readonly wins?: number
  readonly checkPassRate?: number | null
  readonly readable?: number
  readonly runs?: number
}

/**
 * A condition's summary with the fields the keep rule reads.
 *
 * @param condition - The condition.
 * @param standing - Those fields.
 * @param against - The condition its wins are against.
 * @returns The summary.
 */
function summary(condition: string, standing: Standing = {}, against = 'none'): ConditionSummary {
  const { wins, checkPassRate = 1, readable = JUDGEMENTS, runs = RUNS } = standing
  return {
    condition,
    runs,
    words: 0,
    scores: [],
    meanScore: wins ?? null,
    spread: 0,
    winShares: wins === undefined ? {} : { [against]: wins },
    checkPassRate,
    checks: [],
    medianTurns: 1,
    medianTokens: { input: 1, output: 1 },
    medianCostUsd: null,
    medianProductWords: null,
    activationRate: null,
    unknownActivations: 0,
    reach: null,
    judgements: { readable, total: JUDGEMENTS },
  }
}

/**
 * Judges a skill against the baseline.
 *
 * @param mine - The skill's standing.
 * @param none - The baseline's.
 * @param rule - The keep rule.
 * @returns The skill's verdict.
 */
function judge(mine: Standing, none: Standing = {}, rule: KeepRule = RULE) {
  return keepVerdicts([summary('none', none, 'mine'), summary('mine', mine)], rule)[0]
}

describe('keepVerdicts', () => {
  it('keeps a skill that wins more than chance would', () => {
    const verdict = judge({ wins: 0.9 })
    expect(verdict).toMatchObject({ condition: 'mine', baseline: 'none', keep: true })
    expect(verdict?.margin).toBeCloseTo(0.8)
    expect(verdict?.p).toBeLessThan(DEFAULT_ALPHA)
  })

  it('cuts a skill past the margin when chance would do as well', () => {
    const verdict = judge({ wins: 0.7 })
    expect(verdict?.margin).toBeGreaterThan(RULE.margin)
    expect(verdict?.p).toBeGreaterThan(DEFAULT_ALPHA)
    expect(verdict?.keep).toBe(false)
  })

  it('cuts a skill that beats chance by less than the margin', () => {
    const verdict = judge({ wins: 0.9 }, {}, { ...RULE, margin: 0.85 })
    expect(verdict?.p).toBeLessThan(DEFAULT_ALPHA)
    expect(verdict?.keep).toBe(false)
  })

  it('keeps a skill exactly the margin ahead, whatever float rounding makes of it', () => {
    const wins = 32.4 / 36
    expect(judge({ wins }, {}, { ...RULE, margin: 0.8 })?.keep).toBe(true)
  })

  it('cuts a skill the baseline beats', () => {
    expect(judge({ wins: 0 })).toMatchObject({ margin: -1, p: 1, keep: false })
  })

  it('holds a skill to the fixture’s own alpha', () => {
    const { p } = judge({ wins: 0.9 })!
    expect(judge({ wins: 0.9 }, {}, { ...RULE, alpha: p! / 2 })?.keep).toBe(false)
    expect(judge({ wins: 0.7 }, {}, { ...RULE, alpha: 0.5 })?.keep).toBe(true)
  })

  it('cuts a skill that fails checks the baseline passes, whatever the grader says', () => {
    expect(judge({ wins: 1, checkPassRate: 0.5 })?.keep).toBe(false)
  })

  it('judges by the grader alone when the fixture has no checks', () => {
    expect(judge({ wins: 1, checkPassRate: null }, { checkPassRate: null })?.keep).toBe(true)
  })

  it('keeps a skill of three runs only on perfect separation', () => {
    const three = { runs: 3 }
    expect(judge({ ...three, wins: 1 }, three)).toMatchObject({ p: 1 / 20, keep: true })
    expect(judge({ ...three, wins: 8 / 9 }, three)?.keep).toBe(false)
  })

  it('gives no verdict, naming the runs, when too few could ever reach alpha', () => {
    const verdict = judge({ runs: 2, wins: 1 }, { runs: 2 })
    expect(verdict).toMatchObject({
      margin: null,
      p: null,
      keep: null,
      withheld: expect.stringMatching(/too few runs.*mine 2.*none 2/u),
    })
  })

  it('gives no verdict when no judgement between the two could be read', () => {
    expect(judge({})).toMatchObject({ margin: null, keep: null, withheld: expect.any(String) })
  })

  it('gives no verdict, naming the shortfall, when too few of a skill’s judgements are readable', () => {
    expect(judge({ wins: 1, readable: SHORT })).toMatchObject({
      keep: null,
      withheld: expect.stringContaining('mine'),
    })
  })

  it('gives no verdict when too few of the baseline’s judgements are readable', () => {
    expect(judge({ wins: 1 }, { readable: SHORT })).toMatchObject({
      keep: null,
      withheld: expect.stringContaining('none'),
    })
  })

  it('judges a skill when a few of its judgements are unreadable', () => {
    expect(judge({ wins: 1, readable: SHORT + 1 })?.keep).toBe(true)
  })

  it('gives no verdict when the baseline did not run', () => {
    expect(keepVerdicts([summary('mine', { wins: 1 })], RULE)).toEqual([])
  })
})
