// Drawn scenario runs against the machine's GPU lease: another job holding it, its queue, and a
// checkout whose stand-in engine reports what each play held.

import { chmodSync, existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect } from 'vitest'

import { fixture } from './fixtures.ts'

/** A fixture checkout, as fixtures.ts makes one. */
export type Fixture = ReturnType<typeof fixture>

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Registers a folder the current test made, removed after it. */
export function cleanLater(dir: string): void {
  cleanup.push(dir)
}

/** Holds the machine's GPU lease from another repository's job until `release` is called. */
export async function holdGpu(): Promise<{ release: () => void; held: Promise<void> }> {
  const { withGpu } = await import('dev-runtime')
  const other = fixture()
  cleanLater(other.ws.root)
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
export async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/** Whether anyone waits in the machine's GPU queue. */
export async function gpuQueued(): Promise<() => boolean> {
  const { gpuPool } = await import('dev-runtime')
  const waiting = join(gpuPool().directory, 'waiting')
  return () => existsSync(waiting) && readdirSync(waiting).length > 0
}

/** A checkout with the registered scenario solo and a stand-in engine running `script`. */
export function soloCheckout(
  script: (checkout: string) => string,
  recipes: Readonly<Record<string, object>> = {},
): Fixture {
  const recipe = { script: 'tests/a.gd', args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = fixture({
    'project.godot': '[application]\n',
    'tests/a.gd': 'extends Node\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': JSON.stringify({ solo: recipe, ...recipes }),
  })
  cleanLater(f.ws.root)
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
