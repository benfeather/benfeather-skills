import { chmodSync, existsSync, rmSync, writeFileSync } from 'node:fs'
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
  const held = withGpu(other.ws, 'gpu', { operation: 'render run' }, () => {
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

/** Starts `launch` while another job holds the GPU, checks it starts only once that job ends. */
async function behindGpu(launch: () => Promise<unknown>, started: string): Promise<unknown> {
  const gpu = await holdGpu()
  try {
    const running = launch()
    await Bun.sleep(1500)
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
