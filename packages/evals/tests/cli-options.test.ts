import { describe, expect, it } from 'vitest'

import { chosenHarness, chosenTurns, gradingOptions, UsageError } from '../src/cli-options.ts'

/** The `scorecard` flags as they are when none is given. */
const DEFAULTS = { grader: undefined, lean: false }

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
    expect(() => gradingOptions(flags).graderFor('claude')).toThrow(UsageError)
  })

  it('grades every harness with the grader named', () => {
    const { graderFor } = gradingOptions({ ...DEFAULTS, grader: 'codex:some-model' })
    expect(graderFor('claude').models.standard).toBe('some-model')
  })

  it('refuses a grader it can’t read', () => {
    expect(() => gradingOptions({ ...DEFAULTS, grader: 'codex' })).toThrow(UsageError)
  })

  it('leaves the orders to the cohort unless told', () => {
    expect(gradingOptions(DEFAULTS).orders).toBeUndefined()
    expect(gradingOptions({ ...DEFAULTS, orders: 'both' }).orders).toBe('both')
  })

  it('refuses a number of orders it doesn’t know', () => {
    expect(() => gradingOptions({ ...DEFAULTS, orders: 'two' })).toThrow(UsageError)
  })
})

describe('chosenHarness', () => {
  it('finds a harness by its name, and refuses any other', () => {
    expect(chosenHarness('claude').name).toBe('claude')
    expect(() => chosenHarness('unknown')).toThrow(UsageError)
    expect(() => chosenHarness(undefined)).toThrow(UsageError)
  })
})

describe('chosenTurns', () => {
  it('sets no limit unless one is given', () => {
    expect(chosenTurns(undefined)).toBeUndefined()
    expect(chosenTurns('12')).toBe(12)
  })

  it.each(['0', '-1', '1.5', '', 'three'])('refuses %j, which is no number of turns', (text) => {
    expect(() => chosenTurns(text)).toThrow(UsageError)
  })
})
