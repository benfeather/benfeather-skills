import { describe, expect, it } from 'vitest'

import type { Scorecard } from '../src/cohort.ts'
import { formatScorecard } from '../src/format-scorecard.ts'
import { DEFAULT_ALPHA } from '../src/keep-rule.ts'
import type { ConditionSummary } from '../src/scorecard.ts'

/**
 * A condition's summary.
 *
 * @param condition - The condition.
 * @param meanScore - Its mean score, or null when unscored.
 * @returns The summary.
 */
function summary(condition: string, meanScore: number | null): ConditionSummary {
  return {
    condition,
    runs: 3,
    words: meanScore === null ? null : 1234,
    scores: meanScore === null ? [] : [meanScore],
    meanScore,
    spread: meanScore === null ? null : 0.5,
    winShares: {},
    checkPassRate: 1,
    checks: [],
    medianTurns: 4,
    medianTokens: { input: 1000, output: 100 },
    medianCostUsd: 0.1,
    medianProductWords: null,
    activationRate: condition === 'none' ? null : 1,
    unknownActivations: 0,
    reach:
      condition === 'none'
        ? null
        : { briefed: [{ skill: 'tdd', opened: 2, runs: 3 }], unprompted: [], unknown: 0 },
    judgements: { readable: meanScore === null ? 0 : 12, total: 12 },
  }
}

const SCORECARD: Scorecard = {
  fixture: 'synthetic-greet',
  rechecks: [],
  registration: 'digest',
  keep: { baseline: 'none', margin: 0.2 },
  cohorts: [
    {
      harness: 'codex',
      model: 'gpt-6.1-terra',
      effort: 'medium',
      grader: 'claude claude-sonnet-5-5',
      stopped: null,
      orders: 'both',
      conditions: [summary('none', 0.4), summary('mine', 0.6), summary('theirs', null)],
      verdicts: [
        { condition: 'mine', baseline: 'none', margin: 0.2, p: 0.012, keep: true },
        {
          condition: 'theirs',
          baseline: 'none',
          margin: null,
          p: null,
          keep: null,
          withheld: 'too few readable judgements',
        },
      ],
      tie: { pair: ['mine', 'theirs'], winner: 'mine', by: 'words', margin: 0.1, p: 0.34 },
      why: [],
      judgements: [],
    },
  ],
}

describe('formatScorecard', () => {
  const text = formatScorecard(SCORECARD)

  it('gives each condition a row', () => {
    for (const { condition } of SCORECARD.cohorts[0]!.conditions) {
      expect(text).toMatch(new RegExp(`^\\| ${condition} \\|`, 'mu'))
    }
  })

  it('gives each condition its word count, and a dash without one', () => {
    expect(text).toMatch(/^\| mine \| 3 \| 1234 \|/mu)
    expect(text).toMatch(/^\| theirs \| 3 \| – \|/mu)
  })

  it('says how many runs the activation rate leaves out as unknown, only when some are', () => {
    expect(text).not.toContain('unknown')
    const [cohort] = SCORECARD.cohorts
    const conditions = [
      { ...summary('mine', 0.6), activationRate: 0.5, unknownActivations: 1 },
      { ...summary('theirs', 0.4), activationRate: null, unknownActivations: 3 },
    ]
    const unknown = formatScorecard({ ...SCORECARD, cohorts: [{ ...cohort!, conditions }] })
    expect(unknown).toMatch(/^\| mine \|.*\| 50% \(1 unknown\) \|$/mu)
    expect(unknown).toMatch(/^\| theirs \|.*\| – \(3 unknown\) \|$/mu)
  })

  it('says how each skill condition’s skills were reached, and nothing for one without', () => {
    expect(text).toMatch(/^- Skills of mine: briefed to open tdd \(2 of 3 runs\)/mu)
    expect(text).not.toContain('Skills of none')
  })

  it('states each verdict', () => {
    expect(text).toMatch(/^- mine: \*\*keep\*\*/mu)
    expect(text).toMatch(/^- theirs: \*\*no verdict\*\*: too few readable/mu)
  })

  it('names the tie pair’s winner and what settled it, or why there is none', () => {
    expect(text).toMatch(/^- mine against theirs: \*\*mine\*\* wins on words/mu)
    const [cohort] = SCORECARD.cohorts
    const tie = { pair: ['mine', 'theirs'], winner: null, withheld: 'equal words' } as const
    expect(formatScorecard({ ...SCORECARD, cohorts: [{ ...cohort!, tie }] })).toMatch(
      /^- mine against theirs: \*\*no winner\*\*: equal words/mu,
    )
  })

  it('gives p beside each margin', () => {
    expect(text).toMatch(/^- mine: .*margin 0\.20 over none, p 0\.012/mu)
    expect(text).toMatch(/^- mine against theirs: .*margin 0\.10, p 0\.340/mu)
  })

  it('never rounds p down to nothing', () => {
    const [cohort] = SCORECARD.cohorts
    const verdicts = [
      { condition: 'mine', baseline: 'none', margin: 1, p: 1 / 12_870, keep: true },
    ] as const
    expect(formatScorecard({ ...SCORECARD, cohorts: [{ ...cohort!, verdicts }] })).toMatch(
      /^- mine: .*p < 0\.001/mu,
    )
  })

  it('states the alpha the verdicts are held to, the fixture’s own when it has one', () => {
    expect(text).toContain(`p at most ${DEFAULT_ALPHA}`)
    const keep = { ...SCORECARD.keep, alpha: 0.01 }
    expect(formatScorecard({ ...SCORECARD, keep })).toContain('p at most 0.01')
  })
})
