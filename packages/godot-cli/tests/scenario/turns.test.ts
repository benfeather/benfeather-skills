import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect } from 'vitest'
import { z } from 'zod'

import { loadOperations } from '../../src/registry.ts'
import { withDrawing, until } from '../support/fixtures.ts'
import { gpuQueued, holdGpu, soloCheckout } from '../support/gpu-runs.ts'
import { heldGrant } from '../support/held-grant.ts'

await loadOperations()

const base = { script: 'tests/a.gd', alone: true, early: 0, late: null, lateWait: 1 }

/** Clears the stand-in engine soloCheckout set. */
function unsetEngine(): void {
  delete ownEnv()['GODOT']
  delete ownEnv()['GODOT_CLI_VULKAN_GPU']
}

withDrawing(
  'a run with drawn and headless plays holds the GPU only through the drawn one',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let plays = ''
    const f = soloCheckout(
      (checkout) => {
        plays = join(checkout, '../../plays')
        return `echo "$* held=${heldGrant('gpu')}" >> ${plays}`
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

withDrawing(
  'a drawn play whose recipe became timed while it waited gives its slot back and takes the whole lease',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let seen = ''
    const f = soloCheckout((checkout) => {
      seen = join(checkout, '../../slots')
      return `echo ${heldGrant('gpu', true)} >> ${seen}`
    })
    const gpu = await holdGpu()
    try {
      const running = execute('scenario run', { names: ['solo'], render: 'gpu' }, f.ws.root)
      await until(await gpuQueued())
      f.write(
        'tests/scenarios/recipes.json',
        JSON.stringify({ solo: { ...base, args: [], timed: true } }),
      )
      await gpu.release()
      expect(await running).toMatchObject({ error: null })
      expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['"slots": 2'])
    } finally {
      await gpu.release()
      unsetEngine()
    }
  },
)

withDrawing(
  'a play whose recipe changed to draw while an earlier play waited is recorded as it drew (#235)',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { playTimesFile } = await import('../../src/scenario/play-times.ts')
    const f = soloCheckout(() => 'true', {
      first: { ...base, args: ['--first'], render: 'gpu' },
      second: { ...base, args: ['--second'] },
    })
    const gpu = await holdGpu()
    try {
      const running = execute('scenario run', { names: ['first', 'second'] }, f.ws.root)
      await until(await gpuQueued())
      f.write(
        'tests/scenarios/recipes.json',
        JSON.stringify({
          first: { ...base, args: ['--first'], render: 'gpu' },
          second: { ...base, args: ['--second'], render: 'gpu' },
        }),
      )
      await gpu.release()
      expect(await running).toMatchObject({ error: null })
      const plays = readFileSync(playTimesFile(f.ws), 'utf8')
        .trim()
        .split('\n')
        .map((line) =>
          z.looseObject({ name: z.string(), render: z.string() }).parse(JSON.parse(line)),
        )
      expect(plays.find((play) => play.name === 'second')?.render).toBe('gpu')
    } finally {
      await gpu.release()
      unsetEngine()
    }
  },
)
