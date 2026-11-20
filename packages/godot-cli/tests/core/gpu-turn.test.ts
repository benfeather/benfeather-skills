import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { gpuPool, readOwner, withGpu } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { withGpuTurn } from '../../src/core/gpu-turn.ts'
import { claim, leaseHandover, leaseHolder, type HeldLease } from '../../src/core/locks.ts'
import { fixture, restoreEnv } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
  vi.restoreAllMocks()
})

function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return { f, directory: join(f.ws.state, 'locks/workspace') }
}

/** Resolves once `ready` holds, polling, or fails after five seconds. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/** Whether anyone waits in the machine's GPU queue. */
function gpuQueued(): boolean {
  const waiting = join(gpuPool().directory, 'waiting')
  return existsSync(waiting) && readdirSync(waiting).length > 0
}

/** Holds the GPU lease from another repository's run until `release`, giving its grant's env. */
async function holdGpu() {
  const other = fixture()
  cleanup.push(other.close)
  const granted = Promise.withResolvers<Readonly<Record<string, string | undefined>>>()
  const done = Promise.withResolvers<void>()
  const held = withGpu(other.ws, 'gpu', { operation: 'render run' }, (env) => {
    granted.resolve(env)
    return done.promise
  })
  const env = await granted.promise
  cleanup.push(() => {
    done.resolve()
  })
  return {
    env,
    release: async () => {
      done.resolve()
      await held
    },
  }
}

/** Runs `inner` as a child handed the lease at `directory`, which a parent process holds. */
async function asChild<T>(directory: string, inner: (lease: HeldLease) => Promise<T>): Promise<T> {
  const saved = process.env['GODOT_DEV_LEASE_HELD']
  process.env['GODOT_DEV_LEASE_HELD'] = leaseHandover(directory)['GODOT_DEV_LEASE_HELD']
  try {
    const lease = await claim(directory, 'engine run')
    return await inner(lease)
  } finally {
    restoreEnv('GODOT_DEV_LEASE_HELD', saved)
  }
}

it("a child under its parent's GPU grant draws at once and never sets its parent's lease down", async () => {
  const { f, directory } = setup()
  const parent = await claim(directory, 'render run')
  const token = readOwner(directory)?.token
  const gpu = await holdGpu()
  try {
    const drawn = await asChild(directory, async (lease) => {
      const setDown = vi.spyOn(lease, 'setDown')
      const result = await withGpuTurn({ ws: f.ws, checkout: lease }, 'gpu', { env: gpu.env }, () =>
        Promise.resolve(readOwner(directory)?.token),
      )
      expect(setDown).not.toHaveBeenCalled()
      return result
    })
    expect(drawn).toBe(token)
    expect(readOwner(directory)?.token).toBe(token)
  } finally {
    await gpu.release()
    parent.release()
  }
})

it("a child handed its parent's lease without the GPU fails at once, leaving the parent's lease held", async () => {
  const { f, directory } = setup()
  const parent = await claim(directory, 'network run')
  const token = readOwner(directory)?.token
  const gpu = await holdGpu()
  try {
    const stop = new AbortController()
    const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
    const drawing = asChild(directory, (lease) =>
      withGpuTurn({ ws: f.ws, checkout: lease }, 'gpu', { signal: stop.signal }, action),
    )
    // Were it to wait for the GPU instead, its cancel must still leave the parent's lease held.
    setTimeout(() => {
      stop.abort()
    }, 200)
    await expect(drawing).rejects.toMatchObject({ code: 'GPU_NOT_INHERITED' })
    expect(action).not.toHaveBeenCalled()
    expect(readOwner(directory)?.token).toBe(token)
  } finally {
    await gpu.release()
    parent.release()
  }
})

it('a run cancelled while it waits for the GPU ends holding neither lease', async () => {
  const { f, directory } = setup()
  const checkout = await claim(directory, 'scenario run')
  const gpu = await holdGpu()
  try {
    const stop = new AbortController()
    const drawing = withGpuTurn({ ws: f.ws, checkout }, 'gpu', { signal: stop.signal }, () =>
      Promise.resolve(),
    )
    await until(gpuQueued)
    expect(leaseHolder(directory)).toBeNull()
    stop.abort()
    await expect(drawing).rejects.toHaveProperty('name')
    checkout.release()
    expect(leaseHolder(directory)).toBeNull()
    expect(gpuQueued()).toBe(false)
  } finally {
    await gpu.release()
  }
})
