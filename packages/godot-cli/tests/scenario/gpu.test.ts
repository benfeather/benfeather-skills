import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect } from 'vitest'
import { z } from 'zod'

import { loadOperations } from '../../src/registry.ts'
import { withDrawing, until } from '../support/fixtures.ts'
import { cleanLater, gpuQueued, holdGpu, soloCheckout } from '../support/gpu-runs.ts'
import { heldGrant } from '../support/held-grant.ts'
import { answersVersion } from '../support/scenario-work.ts'

await loadOperations()

/**
 * Starts `launch` while another job holds the GPU, checks it starts only once that job ends.
 * @param launch - The launch.
 * @param started - The started.
 * @returns What it gives.
 */
async function behindGpu(launch: () => Promise<unknown>, started: string): Promise<unknown> {
  const gpu = await holdGpu()
  try {
    const running = launch()
    await until(await gpuQueued())
    expect(existsSync(started)).toBe(false)
    await gpu.release()
    const result = await running
    expect(existsSync(started)).toBe(true)
    return result
  } finally {
    await gpu.release()
  }
}

withDrawing(
  "a scenario or render run drawn on the GPU waits for the machine's GPU lease another job holds",
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { fixture } = await import('../support/fixtures.ts')
    const f = fixture({
      'project.godot': '[application]\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
      'tests/scenarios/recipes.json': '{}',
    })
    cleanLater(f.ws.root)
    f.write('.tmp/draft.gd', 'extends Node\n')
    f.write('.tmp/nvidia.json', '{}')
    const started = join(f.ws.root, '.tmp/started')
    const engine = join(f.ws.root, '.tmp/godot')
    writeFileSync(
      engine,
      `#!/bin/sh\n${answersVersion}\ntouch ${started}\necho "Scenario: 1 checks, 0 failures"\n`,
    )
    chmodSync(engine, 0o755)
    ownEnv()['GODOT'] = engine
    // A stand-in for the card's driver: the stand-in engine draws nothing.
    ownEnv()['GODOT_CLI_VULKAN_GPU'] = join(f.ws.root, '.tmp/nvidia.json')
    try {
      const run = { names: ['.tmp/draft.gd'], alone: true, render: 'gpu' }
      const played = await behindGpu(() => execute('scenario run', run, f.ws.root), started)
      expect(played).toMatchObject({ error: null })
      const rendered = join(f.ws.root, '.tmp/rendered')
      const render = { forward: ['touch', rendered], mode: 'gpu' }
      const drawn = await behindGpu(() => execute('render run', render, f.ws.root), rendered)
      expect(drawn).toMatchObject({ error: null })
    } finally {
      delete ownEnv()['GODOT']
      delete ownEnv()['GODOT_CLI_VULKAN_GPU']
    }
  },
)

withDrawing(
  'a drawn scenario run waits for the GPU lease without the checkout lease, and holds both once it plays',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { leaseHolder } = await import('../../src/core/locks.ts')
    const { fixture } = await import('../support/fixtures.ts')
    const f = fixture({
      'project.godot': '[application]\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
      'tests/scenarios/recipes.json': '{}',
    })
    cleanLater(f.ws.root)
    f.write('.tmp/draft.gd', 'extends Node\n')
    f.write('.tmp/nvidia.json', '{}')
    const checkout = join(f.ws.state, 'locks/workspace')
    const held = join(f.ws.root, '.tmp/held')
    const engine = join(f.ws.root, '.tmp/godot')
    writeFileSync(
      engine,
      `#!/bin/sh\n${answersVersion}\n[ -d ${checkout} ] && [ -n ${heldGrant('gpu')} ] && touch ${held}\necho "Scenario: 1 checks, 0 failures"\n`,
    )
    chmodSync(engine, 0o755)
    ownEnv()['GODOT'] = engine
    ownEnv()['GODOT_CLI_VULKAN_GPU'] = join(f.ws.root, '.tmp/nvidia.json')
    const gpu = await holdGpu()
    try {
      const run = { names: ['.tmp/draft.gd'], alone: true, render: 'gpu' }
      const running = execute('scenario run', run, f.ws.root)
      await until(await gpuQueued())
      expect(leaseHolder(checkout)).toBeNull()
      await gpu.release()
      expect(await running).toMatchObject({ error: null })
      expect(existsSync(held)).toBe(true)
      expect(leaseHolder(checkout)).toBeNull()
    } finally {
      await gpu.release()
      delete ownEnv()['GODOT']
      delete ownEnv()['GODOT_CLI_VULKAN_GPU']
    }
  },
)

withDrawing(
  'a drawn run takes the GPU for each repeat in turn, holding the checkout lease through each play',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let tokens = ''
    const f = soloCheckout((checkout) => {
      tokens = join(checkout, '../../tokens')
      return `[ -d ${checkout} ] && echo ${heldGrant('gpu')} >> ${tokens}`
    })
    try {
      const run = { names: ['solo'], render: 'gpu', repeat: 2 }
      expect(await execute('scenario run', run, f.ws.root)).toMatchObject({ error: null })
      const held = readFileSync(tokens, 'utf8').trim().split('\n')
      expect(held).toHaveLength(2)
      // A grant of its own each time: the card is given back between the repeats.
      expect(new Set(held).size).toBe(2)
    } finally {
      delete ownEnv()['GODOT']
      delete ownEnv()['GODOT_CLI_VULKAN_GPU']
    }
  },
)

withDrawing(
  'a drawn run keys its pass on the tree it plays once it has the GPU, not the one it queued on',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const f = soloCheckout(() => 'true')
    const gpu = await holdGpu()
    try {
      const run = { names: ['solo'], render: 'gpu' }
      const running = execute('scenario run', run, f.ws.root)
      await until(await gpuQueued())
      // A commit lands while the run waits for the GPU.
      f.write('notes.md', 'changed while it queued\n')
      await gpu.release()
      expect(await running).toMatchObject({ error: null })
      const again = await execute('scenario run', run, f.ws.root)
      const { data } = z
        .looseObject({
          data: z.looseObject({
            runs: z.array(z.looseObject({ name: z.string(), reused: z.string().optional() })),
          }),
        })
        .parse(again)
      expect(data.runs.map((r) => [r.name, typeof r.reused])).toEqual([['solo', 'string']])
    } finally {
      await gpu.release()
      delete ownEnv()['GODOT']
      delete ownEnv()['GODOT_CLI_VULKAN_GPU']
    }
  },
)

withDrawing(
  'a drawn run plays the recipe as it is once it has the GPU, not as it was when it queued',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let argv = ''
    const f = soloCheckout((checkout) => {
      argv = join(checkout, '../../argv')
      return `echo "$*" >> ${argv}`
    })
    const gpu = await holdGpu()
    try {
      const running = execute('scenario run', { names: ['solo'], render: 'gpu' }, f.ws.root)
      await until(await gpuQueued())
      // The recipe changes while the run waits for the GPU.
      const recipe = { script: 'tests/a.gd', args: ['--fresh-arg'], alone: true, early: 0 }
      f.write(
        'tests/scenarios/recipes.json',
        JSON.stringify({ solo: { ...recipe, late: null, lateWait: 1 } }),
      )
      await gpu.release()
      expect(await running).toMatchObject({ error: null })
      expect(readFileSync(argv, 'utf8')).toContain('--fresh-arg')
    } finally {
      await gpu.release()
      delete ownEnv()['GODOT']
      delete ownEnv()['GODOT_CLI_VULKAN_GPU']
    }
  },
)

withDrawing(
  'a drawn run takes one slot of the GPU lease, and a timed one takes the whole lease',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let seen = ''
    const f = soloCheckout((checkout) => {
      seen = join(checkout, '../../slots')
      return `echo ${heldGrant('gpu', true)} >> ${seen}`
    })
    try {
      for (const timed of [false, true]) {
        const run = { names: ['solo'], render: 'gpu', fresh: true, timed }
        // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
        expect(await execute('scenario run', run, f.ws.root)).toMatchObject({ error: null })
      }
      expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['"slots": 1', '"slots": 2'])
    } finally {
      delete ownEnv()['GODOT']
      delete ownEnv()['GODOT_CLI_VULKAN_GPU']
    }
  },
)
