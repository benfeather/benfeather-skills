// The repository's engine pool as blender-dev sizes it, and a run's claim with no cap.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { gib } from '@benfeather-skills/engine-runtime'
import { describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { blenderEngine, blenderMemory, blenderPool, guiEngine } from '../src/limits.ts'
import { fakeBlender, session } from './fake.ts'

describe("the pool's size", () => {
  const poolWith = (profile: string) => {
    vi.stubEnv('GODOT_DEV_SLOTS', '')
    const ws = checkout(session(fakeBlender()).cwd)
    writeFileSync(join(ws.root, 'godot-dev.json'), profile)
    return blenderPool(ws)
  }

  it("follows godot-dev.json's engine.slots, so both tools share one size", () => {
    expect(poolWith('{"engine":{"slots":3}}')).toMatchObject({
      size: 3,
      source: 'godot-dev.json engine.slots',
    })
  })

  it.each(['{"engine":{"slots":"three"}}', '{ not json'])(
    'ignores a godot-dev.json of %s',
    (profile) => {
      expect(poolWith(profile).source).not.toMatch(/godot-dev\.json/u)
    },
  )
})

it("claims a run's recent peak with headroom when BLENDER_DEV_MEMORY_GB caps nothing", () => {
  const capped = blenderEngine({ BLENDER_DEV_MEMORY_GB: '0' }, 1).memory
  expect(capped.limitBytes).toBeUndefined()
  expect(capped.claimBytes).toBeGreaterThan(gib)
  expect(capped.claimBytes).toBeLessThan(2 * gib)
})

describe('memory settings', () => {
  it.each(['lots', '-1', 'Infinity'])('refuse %s GB as INVALID_ARGUMENT', (value) => {
    expect(() => blenderMemory({ BLENDER_DEV_MEMORY_GB: value })).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
  })

  it('refuse a GUI claim of 0 GB: GUI Blender always claims engine memory', () => {
    expect(() => guiEngine({ BLENDER_DEV_GUI_MEMORY_GB: '0' })).toThrow(
      expect.objectContaining({
        code: 'INVALID_ARGUMENT',
        message: expect.stringMatching(/over 0/u),
      }),
    )
  })
})
