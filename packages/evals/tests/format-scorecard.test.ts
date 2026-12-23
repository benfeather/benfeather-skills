import { describe, expect, it } from 'vitest'

import { formatScorecard } from '../src/format-scorecard.ts'
import type { ConditionSummary, Scorecard } from '../src/scorecard.ts'

/**
 * A condition's summary.
 *
 * @param condition - The condition.
 * @param medianScore - Its median score, or null when unscored.
 * @returns The summary.
 */
function summary(condition: string, medianScore: number | null): ConditionSummary {
  return {
    condition,
    runs: 3,
    words: medianScore === null ? null : 1234,
    scores: medianScore === null ? [] : [medianScore],
    medianScore,
    spread: medianScore === null ? null : 0.5,
    needsMoreRuns: condition === 'mine',
    checkPassRate: 1,
    checks: [],
    medianTurns: 4,
    medianTokens: { input: 1000, output: 100 },
    activationRate: condition === 'none' ? null : 1,
    judgements: { readable: medianScore === null ? 0 : 12, total: 12 },
  }
}

const SCORECARD: Scorecard = {
  fixture: 'synthetic-greet',
  registration: 'digest',
  keep: { baseline: 'none', margin: 0.2 },
  cohorts: [
    {
      harness: 'codex',
      model: 'gpt-6.1-terra',
      effort: 'medium',
      grader: 'claude claude-sonnet-5-5',
      stopped: null,
      conditions: [summary('none', 0.4), summary('mine', 0.6), summary('theirs', null)],
      verdicts: [
        { condition: 'mine', baseline: 'none', margin: 0.2, keep: true },
        {
          condition: 'theirs',
          baseline: 'none',
          margin: null,
          keep: null,
          withheld: 'too few readable judgements',
        },
      ],
      tie: { pair: ['mine', 'theirs'], winner: 'mine', by: 'words', margin: 0.1 },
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

  it('flags only the condition that needs more runs', () => {
    expect(text.match(/^- .*\*\*needs \d+ runs\*\*/gmu)).toEqual([
      expect.stringMatching(/^- mine:/u),
    ])
  })
})
