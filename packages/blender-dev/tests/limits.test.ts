// The repository's engine pool as the machine's config sizes it, and a run's claim with no cap.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { gib, ownEnv } from '@benfeather-skills/engine-runtime'
import { describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { blenderEngine, blenderMemory, blenderPool, guiEngine } from '../src/limits.ts'
import { fakeBlender, session } from './fake.ts'

it("sizes the pool by the machine's config, not by a project's godot-dev.json", () => {
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '')
  const ws = checkout(session(fakeBlender()).cwd)
  writeFileSync(join(ws.root, 'godot-dev.json'), '{"engine":{"slots":3}}')
  const config = join(String(ownEnv()['XDG_CONFIG_HOME']), 'engine-runtime', 'config.json')
  mkdirSync(dirname(config), { recursive: true })
  writeFileSync(config, '{"slots":5}')
  expect(blenderPool(ws)).toMatchObject({ size: 5, source: `slots in ${config}` })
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
