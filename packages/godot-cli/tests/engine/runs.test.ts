import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { fixture, inIsolation, restoreEnv, testLimitMs } from '../support/fixtures.ts'
import { heldGrant } from '../support/held-grant.ts'

await loadOperations()

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
  vi.unstubAllEnvs()
})

it('seed sweep needs a script, given or configured, and one that exists', async () => {
  const f = fixture()
  fixtures.push(f)
  expect((await execute('seed sweep', { first: 0, count: 2 }, f.ws.root)).error?.code).toBe(
    'FEATURE_NOT_CONFIGURED',
  )
  expect(
    (await execute('seed sweep', { first: 0, count: 2, script: 'missing.gd' }, f.ws.root)).error
      ?.code,
  ).toBe('FILE_NOT_FOUND')
})

inIsolation(
  "seed sweep stops a shard at its script's error and fails, naming the error and its line",
  async () => {
    const f = fixture({
      'project.godot': '[application]\n',
      'sweep_error.gd': 'extends SceneTree\n',
    })
    fixtures.push(f)
    const before = ownEnv()['GODOT']
    ownEnv()['GODOT'] = fakeEngine(f.ws.root)
    try {
      const started = Date.now()
      const input = {
        first: 0,
        count: 4,
        shards: 2,
        script: 'sweep_error.gd',
        forward: ['--size', '0'],
      }
      const { error } = await execute('seed sweep', input, f.ws.root)
      // The fake idles 30 s after its error, as Godot does on a -s script that never reaches quit().
      expect((Date.now() - started) / 1000).toBeLessThan(15)
      expect(error?.code).toBe('SWEEP_FAILED')
      expect(error?.message).toContain('SCRIPT ERROR: Invalid call.')
      expect(error?.message).toContain('at: run_seed (res://sweep_error.gd:12)')
      // The error is charged to the seed the shard was playing, which replays alone.
      expect(error?.message).toMatch(/^3 of 4 seeds passed; FAIL seed 1;/u)
      expect(error?.message).toContain(
        'replay: godot-cli seed sweep 1 1 --script sweep_error.gd -- --size 0',
      )
    } finally {
      restoreEnv('GODOT', before)
    }
  },
  testLimitMs,
)

inIsolation(
  'seed sweep fails a shard that exits 0 having reported none of its seeds',
  async () => {
    const f = fixture({
      'project.godot': '[application]\n',
      'sweep_quiet.gd': 'extends SceneTree\n',
    })
    fixtures.push(f)
    const before = ownEnv()['GODOT']
    ownEnv()['GODOT'] = fakeEngine(f.ws.root)
    try {
      const input = { first: 0, count: 4, shards: 2, script: 'sweep_quiet.gd' }
      const { error } = await execute('seed sweep', input, f.ws.root)
      expect(error?.code).toBe('SWEEP_FAILED')
      expect(error?.message).toMatch(/^2 of 4 seeds passed; 2 not reported/u)
      const passed = await execute('seed sweep', { ...input, count: 2, shards: 1 }, f.ws.root)
      expect(passed.error).toBeNull()
      expect(passed.data).toMatchObject({ verdict: { outcome: 'passed' } })
    } finally {
      restoreEnv('GODOT', before)
    }
  },
  testLimitMs,
)

inIsolation(
  "seed sweep's result says when a shard's claim took the machine's whole engine memory budget (#213)",
  async () => {
    const f = fixture({
      'project.godot': '[application]\n',
      'sweep_quiet.gd': 'extends SceneTree\n',
    })
    fixtures.push(f)
    vi.stubEnv('GODOT', fakeEngine(f.ws.root))
    // Under a shard's headless claim, so it takes the whole budget and runs alone.
    vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '0.5')
    const input = { first: 0, count: 2, shards: 1, script: 'sweep_quiet.gd' }
    const passed = await execute('seed sweep', input, f.ws.root)
    expect(passed.error).toBeNull()
    expect(passed.data).toMatchObject({
      note: expect.stringMatching(/more than the pool/u) as unknown,
    })
  },
  testLimitMs,
)

inIsolation(
  'network run --mode gpu holds the GPU lease and its Godot slot for its command, whose admission names both',
  async () => {
    const f = fixture()
    fixtures.push(f)
    const forward = ['sh', '-c', `echo "gpu=${heldGrant('gpu')} slot=${heldGrant('slots')}"`]
    const drawn = await execute('network run', { forward, mode: 'gpu' }, f.ws.root)
    // The command's own output, not data.command, which echoes the script text whatever ran.
    expect(z.looseObject({ output: z.string() }).parse(drawn.data).output).toMatch(
      /^gpu=\S+ slot=\S+/u,
    )
    const plain = await execute('network run', { forward }, f.ws.root)
    expect(z.looseObject({ output: z.string() }).parse(plain.data).output).toMatch(
      /^gpu= slot=\S+/u,
    )
  },
  testLimitMs,
)
