import { describe, expect, it } from 'vitest'

import { gradingOptions, UsageError } from '../src/cli-options.ts'

/** The `scorecard` flags as they are when none is given. */
const DEFAULTS = { grader: undefined, lean: false, orders: 'both' }

const REQUEST = { prompt: 'Judge.', model: 'model-x', effort: 'medium' } as const

describe('gradingOptions', () => {
  it('calls a Claude grader without its tools only when asked to', () => {
    const plain = gradingOptions(DEFAULTS).graderFor('claude')
    const lean = gradingOptions({ ...DEFAULTS, lean: true }).graderFor('claude')
    expect(plain.command(REQUEST)).not.toContain('--tools')
    expect(lean.command(REQUEST)).toContain('--tools')
    expect(lean.models).toEqual(plain.models)
  })

  it('refuses a lean call from a named grader that has none', () => {
    const flags = { ...DEFAULTS, lean: true, grader: 'codex:some-model' }
    expect(() => gradingOptions(flags)).toThrow(UsageError)
  })

  it('refuses a number of orders it doesn’t know', () => {
    expect(() => gradingOptions({ ...DEFAULTS, orders: 'two' })).toThrow(UsageError)
  })
})
