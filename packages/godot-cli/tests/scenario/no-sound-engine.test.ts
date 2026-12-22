// A drawn scenario run on the real engine, on a machine with no sound card or server (CI's runner).
import { join } from 'node:path'

import { afterEach, expect, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawnRender, useFixtures, withDrawing, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

// A runner that checks nothing but its own start, so the run passes unless the engine logs an error.
const runner = `extends SceneTree
func _initialize() -> void:
\tprint("Scenario: 1 checks, 0 failures")
\tquit()
`

withDrawing(
  'a drawn scenario run passes on a machine with no sound server or card',
  async () => {
    const recipe = {
      script: 'tests/a.gd',
      args: [],
      alone: true,
      early: 0,
      late: null,
      lateWait: 1,
    }
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'tests/a.gd': 'extends Node\n',
      'tests/scenarios/drive.gd': runner,
      'tests/scenarios/recipes.json': JSON.stringify({ solo: recipe }),
    })
    // No PulseAudio server to reach, and an ALSA config that names no card.
    f.write('.tmp/alsa.conf', '')
    vi.stubEnv('PULSE_SERVER', 'unix:/nonexistent')
    vi.stubEnv('ALSA_CONFIG_PATH', join(f.ws.root, '.tmp/alsa.conf'))
    const result = await execute(
      'scenario run',
      { names: ['solo'], render: drawnRender },
      f.ws.root,
    )
    expect(result.error).toBeNull()
  },
  testLimitMs,
)
