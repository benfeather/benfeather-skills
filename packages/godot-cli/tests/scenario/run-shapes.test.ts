// What a scenario run's result says of how it played: its seed, step, clients, shots and memory.
import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, vi } from 'vitest'

import { execute, z } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { inIsolation, useFixtures } from '../support/fixtures.ts'
import { answersVersion } from '../support/scenario-work.ts'

await loadOperations()

const setup = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

/**
 * A project with one stepped check that takes shots and draws only its host, a stand-in engine
 * that logs `script`'s lines, and a stand-in GPU driver.
 *
 * @param engine - The engine's settings in the profile.
 * @param script - What the stand-in prints.
 * @param seedPattern - The seed pattern.
 * @returns The fixture.
 */
function project(engine: object, script: string, seedPattern?: string) {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      check: {
        ...recipe,
        script: 'tests/scenarios/a.gd',
        fixedFps: 30,
        shots: true,
        headlessClients: true,
      },
    }),
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      engine,
      scenarios: {
        manifest: 'tests/scenarios/recipes.json',
        runner: 'tests/scenarios/drive.gd',
        ...(seedPattern === undefined ? {} : { seedPattern }),
      },
    }),
  })
  f.write('.tmp/godot', `#!/bin/sh\n${answersVersion}\n${script}\n`)
  chmodSync(join(f.ws.root, '.tmp/godot'), 0o755)
  vi.stubEnv('GODOT', join(f.ws.root, '.tmp/godot'))
  f.write('.tmp/nvidia.json', '{}')
  vi.stubEnv('GODOT_CLI_VULKAN_GPU', join(f.ws.root, '.tmp/nvidia.json'))
  return f
}

/** A run's result, as far as these tests read it. */
const played = z.object({
  runs: z.array(
    z.object({
      warning: z.string().optional(),
      seed: z.number().optional(),
      memory: z.object({ peakGB: z.number() }).optional(),
      copies: z.array(z.object({ log: z.string() })),
    }),
  ),
})

inIsolation(
  'a run passes the seed it was given and its step, and says --no-shots lost its shots',
  async () => {
    const f = project({ memoryGB: 0 }, 'echo "args: $*"\necho "Scenario: 1 checks, 0 failures"')
    const result = await execute(
      'scenario run',
      { names: ['check'], seed: 5, noShots: true },
      f.ws.root,
    )
    const [run] = played.parse(result.data).runs
    expect(run?.warning).toMatch(/--no-shots played check/u)
    expect(run?.memory).toBeUndefined()
    const log = readFileSync(run?.copies[0]?.log ?? '', 'utf8')
    expect(log).toContain('--seed 5')
    expect(log).toContain('--fixed-fps 30')
  },
)

inIsolation(
  'a run of a random seed names the seed it played, and a replay claims by its peak',
  async () => {
    const f = project(
      {},
      'echo "spawning hotel.tscn from seed 77"\nsleep 0.6\necho "Scenario: 1 checks, 0 failures"',
      'from seed (\\d+)',
    )
    const first = await execute('scenario run', { names: ['check'] }, f.ws.root)
    expect(played.parse(first.data).runs[0]?.seed).toBe(77)
    const again = await execute('scenario run', { names: ['check'] }, f.ws.root)
    expect(again.error).toBeNull()
  },
)
