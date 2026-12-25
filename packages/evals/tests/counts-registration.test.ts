import { describe, expect, it } from 'vitest'

import { registrationOf } from '../src/registration.ts'
import { loadGreet } from './harness-fixtures.ts'
import { STRAYED } from './strays.ts'

describe('a fixture’s behaviour counts', () => {
  it('are registered, and a fixture that declares none keeps the registration it had', async () => {
    const { fixture: greet } = await loadGreet()
    const keep = { baseline: 'none', margin: 0.2 }
    const fixture = { ...greet, rubric: 'Judge.', keep, checks: [], checkFiles: {} }
    const digest = registrationOf(fixture)
    // What a fixture of these fields was registered as before counts existed.
    expect(digest).toBe('f7a42b9b46a2189c91a63243109fefa25816eb7133cbe0a1f4f0b618ba46778b')
    const counted = registrationOf({ ...fixture, counts: [STRAYED] })
    const flipped = registrationOf({ ...fixture, counts: [{ ...STRAYED, better: 'more' }] })
    expect(new Set([digest, counted, flipped]).size).toBe(3)
  })
})
