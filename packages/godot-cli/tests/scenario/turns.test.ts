import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import '../../src/scenario/scenarios.ts'
import { isolation } from '../support/fixtures.ts'
import { gpuQueued, holdGpu, soloCheckout, until } from '../support/gpu-runs.ts'

const hasXvfb = isolation && Bun.which('Xvfb') !== null
const base = { script: 'tests/a.gd', alone: true, early: 0, late: null, lateWait: 1 }

/** Clears the stand-in engine soloCheckout set. */
function unsetEngine(): void {
  delete process.env['GODOT']
  delete process.env['GODOT_DEV_VULKAN_GPU']
}

it.skipIf(!hasXvfb)(
  'a run with drawn and headless plays holds the GPU only through the drawn one',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let plays = ''
    const f = soloCheckout(
      (checkout) => {
        plays = join(checkout, '../../plays')
        return `echo "$* held=$GODOT_DEV_GPU_HELD" >> ${plays}`
      },
      {
        drawn: { ...base, args: ['--drawn'], render: 'gpu' },
        check: { ...base, args: ['--check'] },
      },
    )
    try {
      const run = { names: ['drawn', 'check'] }
      expect(await execute('scenario run', run, f.ws.root)).toMatchObject({ error: null })
      const lines = readFileSync(plays, 'utf8').trim().split('\n')
      expect(lines.find((line) => line.includes('--drawn'))).toMatch(/held=\S+$/u)
      expect(lines.find((line) => line.includes('--check'))).toMatch(/held=$/u)
    } finally {
      unsetEngine()
    }
  },
)

it.skipIf(!hasXvfb)(
  'a drawn play whose recipe became timed while it waited gives its slot back and takes the whole lease',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { gpuPool } = await import('dev-runtime')
    let seen = ''
    const f = soloCheckout((checkout) => {
      seen = join(checkout, '../../slots')
      const holders = join(gpuPool().directory, 'holders')
      return `grep -o '"slots": [0-9]*' ${holders}/$GODOT_DEV_GPU_HELD.json >> ${seen}`
    })
    const gpu = await holdGpu()
    try {
      const running = execute('scenario run', { names: ['solo'], render: 'gpu' }, f.ws.root)
      await until(await gpuQueued())
      f.write(
        'tests/scenarios/recipes.json',
        JSON.stringify({ solo: { ...base, args: [], timed: true } }),
      )
      gpu.release()
      await gpu.held
      expect(await running).toMatchObject({ error: null })
      expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['"slots": 2'])
    } finally {
      gpu.release()
      unsetEngine()
    }
  },
)
