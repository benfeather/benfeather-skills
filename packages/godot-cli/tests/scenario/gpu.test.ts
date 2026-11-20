import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import '../../src/engine/runs.ts'
import '../../src/scenario/scenarios.ts'
import { isolation } from '../support/fixtures.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Holds the machine's GPU lease from another repository's job until `release` is called. */
async function holdGpu(): Promise<{ release: () => void; held: Promise<void> }> {
  const { fixture } = await import('../support/fixtures.ts')
  const { withGpu } = await import('dev-runtime')
  const other = fixture()
  cleanup.push(other.ws.root)
  const granted = Promise.withResolvers<void>()
  const done = Promise.withResolvers<void>()
  const held = withGpu(other.ws, 'gpu', { operation: 'render run', timed: true }, () => {
    granted.resolve()
    return done.promise
  })
  await granted.promise
  return {
    release: () => {
      done.resolve()
    },
    held,
  }
}

/** Resolves once `ready` holds, polling, or fails after ten seconds. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/** Whether anyone waits in the machine's GPU queue. */
async function gpuQueued(): Promise<() => boolean> {
  const { gpuPool } = await import('dev-runtime')
  const waiting = join(gpuPool().directory, 'waiting')
  return () => existsSync(waiting) && readdirSync(waiting).length > 0
}

/** Starts `launch` while another job holds the GPU, checks it starts only once that job ends. */
async function behindGpu(launch: () => Promise<unknown>, started: string): Promise<unknown> {
  const gpu = await holdGpu()
  try {
    const running = launch()
    await until(await gpuQueued())
    expect(existsSync(started)).toBe(false)
    gpu.release()
    await gpu.held
    const result = await running
    expect(existsSync(started)).toBe(true)
    return result
  } finally {
    gpu.release()
  }
}

const hasXvfb = isolation && Bun.which('Xvfb') !== null

it.skipIf(!hasXvfb)(
  "a scenario or render run drawn on the GPU waits for the machine's GPU lease another job holds",
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { fixture } = await import('../support/fixtures.ts')
    const f = fixture({
      'project.godot': '[application]\n',
      'tests/scenarios/drive.gd': 'extends SceneTree\n',
      'tests/scenarios/recipes.json': '{}',
    })
    cleanup.push(f.ws.root)
    f.write('.tmp/draft.gd', 'extends Node\n')
    f.write('.tmp/nvidia.json', '{}')
    const started = join(f.ws.root, '.tmp/started')
    const engine = join(f.ws.root, '.tmp/godot')
    writeFileSync(engine, `#!/bin/sh\ntouch ${started}\necho "Scenario: 1 checks, 0 failures"\n`)
    chmodSync(engine, 0o755)
    process.env['GODOT'] = engine
    // A stand-in for the card's driver: the stand-in engine draws nothing.
    process.env['GODOT_DEV_VULKAN_GPU'] = join(f.ws.root, '.tmp/nvidia.json')
    try {
      const run = { names: ['.tmp/draft.gd'], alone: true, render: 'gpu' }
      const played = await behindGpu(() => execute('scenario run', run, f.ws.root), started)
      expect(played).toMatchObject({ error: null })
      const rendered = join(f.ws.root, '.tmp/rendered')
      const render = { forward: ['touch', rendered], mode: 'gpu' }
      const drawn = await behindGpu(() => execute('render run', render, f.ws.root), rendered)
      expect(drawn).toMatchObject({ error: null })
    } finally {
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
)

it.skipIf(!hasXvfb)(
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
    cleanup.push(f.ws.root)
    f.write('.tmp/draft.gd', 'extends Node\n')
    f.write('.tmp/nvidia.json', '{}')
    const checkout = join(f.ws.state, 'locks/workspace')
    const held = join(f.ws.root, '.tmp/held')
    const engine = join(f.ws.root, '.tmp/godot')
    writeFileSync(
      engine,
      `#!/bin/sh\n[ -d ${checkout} ] && [ -n "$GODOT_DEV_GPU_HELD" ] && touch ${held}\necho "Scenario: 1 checks, 0 failures"\n`,
    )
    chmodSync(engine, 0o755)
    process.env['GODOT'] = engine
    process.env['GODOT_DEV_VULKAN_GPU'] = join(f.ws.root, '.tmp/nvidia.json')
    const gpu = await holdGpu()
    try {
      const run = { names: ['.tmp/draft.gd'], alone: true, render: 'gpu' }
      const running = execute('scenario run', run, f.ws.root)
      await until(await gpuQueued())
      expect(leaseHolder(checkout)).toBeNull()
      gpu.release()
      await gpu.held
      expect(await running).toMatchObject({ error: null })
      expect(existsSync(held)).toBe(true)
      expect(leaseHolder(checkout)).toBeNull()
    } finally {
      gpu.release()
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
)

/** A checkout with the registered scenario solo and a stand-in engine running `script`. */
async function soloCheckout(script: (checkout: string) => string) {
  const { fixture } = await import('../support/fixtures.ts')
  const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/a.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': JSON.stringify({ solo: recipe }),
  })
  cleanup.push(f.ws.root)
  f.write('.tmp/nvidia.json', '{}')
  const engine = join(f.ws.root, '.tmp/godot')
  writeFileSync(
    engine,
    `#!/bin/sh\n${script(join(f.ws.state, 'locks/workspace'))}\necho "Scenario: 1 checks, 0 failures"\n`,
  )
  chmodSync(engine, 0o755)
  process.env['GODOT'] = engine
  process.env['GODOT_DEV_VULKAN_GPU'] = join(f.ws.root, '.tmp/nvidia.json')
  return f
}

it.skipIf(!hasXvfb)(
  'a drawn run takes the GPU for each repeat in turn, holding the checkout lease through each play',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let tokens = ''
    const f = await soloCheckout((checkout) => {
      tokens = join(checkout, '../../tokens')
      return `[ -d ${checkout} ] && echo "$GODOT_DEV_GPU_HELD" >> ${tokens}`
    })
    try {
      const run = { names: ['solo'], render: 'gpu', repeat: 2 }
      expect(await execute('scenario run', run, f.ws.root)).toMatchObject({ error: null })
      const held = readFileSync(tokens, 'utf8').trim().split('\n')
      expect(held).toHaveLength(2)
      // A grant of its own each time: the card is given back between the repeats.
      expect(new Set(held).size).toBe(2)
    } finally {
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
)

it.skipIf(!hasXvfb)(
  'a drawn run keys its pass on the tree it plays once it has the GPU, not the one it queued on',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const f = await soloCheckout(() => 'true')
    const gpu = await holdGpu()
    try {
      const run = { names: ['solo'], render: 'gpu' }
      const running = execute('scenario run', run, f.ws.root)
      await until(await gpuQueued())
      // A commit lands while the run waits for the GPU.
      f.write('notes.md', 'changed while it queued\n')
      gpu.release()
      await gpu.held
      expect(await running).toMatchObject({ error: null })
      const again = await execute('scenario run', run, f.ws.root)
      const { data } = again as { data: { runs: { name: string; reused?: string }[] } }
      expect(data.runs.map((r) => [r.name, typeof r.reused])).toEqual([['solo', 'string']])
    } finally {
      gpu.release()
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
)

it.skipIf(!hasXvfb)(
  'a drawn run plays the recipe as it is once it has the GPU, not as it was when it queued',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    let argv = ''
    const f = await soloCheckout((checkout) => {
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
      gpu.release()
      await gpu.held
      expect(await running).toMatchObject({ error: null })
      expect(readFileSync(argv, 'utf8')).toContain('--fresh-arg')
    } finally {
      gpu.release()
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
)

it.skipIf(!hasXvfb)(
  'a drawn run takes one slot of the GPU lease, and a timed one takes both',
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { gpuPool } = await import('dev-runtime')
    let seen = ''
    const f = await soloCheckout((checkout) => {
      seen = join(checkout, '../../slots')
      const holders = join(gpuPool().directory, 'holders')
      return `grep -o '"slots": [0-9]*' ${holders}/$GODOT_DEV_GPU_HELD.json >> ${seen}`
    })
    try {
      for (const timed of [false, true]) {
        const run = { names: ['solo'], render: 'gpu', fresh: true, timed }
        expect(await execute('scenario run', run, f.ws.root)).toMatchObject({ error: null })
      }
      expect(readFileSync(seen, 'utf8').trim().split('\n')).toEqual(['"slots": 1', '"slots": 2'])
    } finally {
      delete process.env['GODOT']
      delete process.env['GODOT_DEV_VULKAN_GPU']
    }
  },
)
