import { dirname } from 'node:path'

import { describe, expect, it } from 'vitest'

import { engineVersion } from '../../src/selftest/fixture.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { defined } from '../support/fixtures.ts'
import { useFolders } from '../support/temp-folders.ts'

const folder = useFolders('selftest-fixture-')

describe('engineVersion', () => {
  it("reads $GODOT's major and minor version", () => {
    expect(engineVersion({ GODOT: fakeEngine(folder()) })).toBe('4.7')
  })

  it('runs the godot on PATH without $GODOT', () => {
    expect(engineVersion({ PATH: dirname(fakeEngine(folder())) })).toBe('4.7')
  })

  it('falls back to 4.0 when the engine prints no version', () => {
    expect(engineVersion({ GODOT: defined(Bun.which('true'), 'true') })).toBe('4.0')
  })
})
