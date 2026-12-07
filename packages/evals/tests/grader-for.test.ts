import { describe, expect, it } from 'vitest'

import { graderFor, HARNESSES } from '../src/harnesses/all.ts'

describe('graderFor', () => {
  it('grades each harness’s runs with the other provider’s', () => {
    for (const [name, harness] of HARNESSES) {
      const grader = graderFor(name)
      expect(grader.name).not.toBe(name)
      expect(grader.models.standard).not.toBe(harness.models.standard)
    }
  })

  it('refuses runs from a harness it doesn’t know', () => {
    expect(() => graderFor('unknown')).toThrow(expect.objectContaining({ reason: 'bad-run' }))
  })
})
