import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { gpuPool, Job, readOwner, run, withGpu, withSlots } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { claim } from '../../src/core/claim.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { withGpuTurn } from '../../src/core/gpu-turn.ts'
import { leaseHandover, leaseHolder } from '../../src/core/locks.ts'
import { define, execute } from '../../src/core/operations.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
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

/**
 * Draws on the GPU inside withGpuTurn, refusing to wait more than 300 ms for it: a run that waited
 * rather than fail fast is stopped, so its test fails on the abort, not on its own timeout.
 */
function drawBriefly(
  ctx: Parameters<typeof withGpuTurn>[0],
  env: Readonly<Record<string, string | undefined>>,
  action: () => Promise<unknown>,
) {
  const stop = new AbortController()
  const timer = setTimeout(() => {
    stop.abort()
  }, 300)
  return withGpuTurn(
    ctx,
    'gpu',
    { env, signal: stop.signal, operation: 'engine run' },
    action,
  ).finally(() => {
    clearTimeout(timer)
  })
}

it('an own-lease run under a parent holding the GPU (render run --mode gpu, then engine run --render gpu) draws at once, holding its lease', async () => {
  const { f, directory } = setup()
  const gpu = await holdGpu()
  try {
    const checkout = await claim(directory, 'engine run')
    const token = readOwner(directory)?.token
    const setDown = vi.spyOn(checkout, 'setDown')
    const drawn = await drawBriefly({ ws: f.ws, checkout }, gpu.env, () =>
      Promise.resolve(readOwner(directory)?.token),
    )
    expect(setDown).not.toHaveBeenCalled()
    expect(drawn).toBe(token)
    checkout.release()
  } finally {
    await gpu.release()
  }
})

it('an own-lease run under a parent holding a Godot slot but no GPU (render run in software) fails at once, setting nothing down', async () => {
  const { f, directory } = setup()
  const gpu = await holdGpu()
  try {
    await withSlots(f.ws, 1, { pool: godotPool(f.ws) }, async (slotEnv) => {
      const checkout = await claim(directory, 'engine run')
      const token = readOwner(directory)?.token
      const setDown = vi.spyOn(checkout, 'setDown')
      const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
      await expect(drawBriefly({ ws: f.ws, checkout }, slotEnv, action)).rejects.toMatchObject({
        code: 'GPU_NOT_INHERITED',
        message: expect.stringMatching(
          /Godot slots.*render run --mode gpu or network run --mode gpu/u,
        ) as unknown,
      })
      expect(setDown).not.toHaveBeenCalled()
      expect(action).not.toHaveBeenCalled()
      expect(readOwner(directory)?.token).toBe(token)
      checkout.release()
    })
  } finally {
    await gpu.release()
  }
})

it('a run without a lease of its own under an operation that handed the checkout lease down (render run --mode gpu under compare builds) fails at once', async () => {
  const { f, directory } = setup()
  const parent = await claim(directory, 'compare builds')
  const token = readOwner(directory)?.token
  const gpu = await holdGpu()
  try {
    const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
    const env = { ...process.env, ...leaseHandover(directory) }
    await expect(drawBriefly({ ws: f.ws }, env, action)).rejects.toMatchObject({
      code: 'GPU_NOT_INHERITED',
      message: expect.stringMatching(
        /handed it the checkout lease.*run it on its own, outside the operation/u,
      ) as unknown,
    })
    expect(action).not.toHaveBeenCalled()
    expect(readOwner(directory)?.token).toBe(token)
  } finally {
    await gpu.release()
    parent.release()
  }
})

it('an exclusive child given the checkout lease by its parent (engine run under compare builds) fails at once', async () => {
  const { f, directory } = setup()
  const parent = await claim(directory, 'compare builds')
  const token = readOwner(directory)?.token
  vi.stubEnv('GODOT_DEV_LEASE_HELD', leaseHandover(directory)['GODOT_DEV_LEASE_HELD'])
  const child = await claim(directory, 'engine run')
  vi.unstubAllEnvs()
  const gpu = await holdGpu()
  try {
    expect(child.handedOver).toBe(true)
    const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
    // The env no longer names the handover: only the child's own lease can tell it was handed down.
    await expect(
      drawBriefly({ ws: f.ws, checkout: child }, process.env, action),
    ).rejects.toMatchObject({
      code: 'GPU_NOT_INHERITED',
    })
    expect(action).not.toHaveBeenCalled()
    expect(readOwner(directory)?.token).toBe(token)
  } finally {
    await gpu.release()
    parent.release()
  }
})

it('a run without a lease of its own and no live handover waits for the GPU as before', async () => {
  const { f, directory } = setup()
  const gpu = await holdGpu()
  try {
    // A stale handover from a lease long gone names no live holder.
    const env = { ...process.env, GODOT_DEV_LEASE_HELD: 'gone' }
    const drawing = withGpuTurn({ ws: f.ws }, 'gpu', { env }, () => Promise.resolve('drawn'))
    await until(gpuQueued)
    expect(leaseHolder(directory)).toBeNull()
    await gpu.release()
    await expect(drawing).resolves.toBe('drawn')
  } finally {
    await gpu.release()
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

define({
  name: 'fixture drawn run',
  description: 'A drawn run that starts one process once it has the GPU and its checkout.',
  schema: z.object({}).strict(),
  job: true,
  exclusive: true,
  handler: (ctx) =>
    withGpuTurn(ctx, 'gpu', ctx, async (env) => {
      await run(['touch', 'started'], { cwd: ctx.ws.root, env, signal: ctx.signal })
      return null
    }),
})

/**
 * A drawn run inside a wrapper job (network run), as a godot-dev command the wrapper started: its
 * process environment names the wrapper's job.
 */
function innerRun(f: ReturnType<typeof setup>['f']) {
  const wrapper = new Job(f.ws, 'network run', {})
  vi.stubEnv('GODOT_DEV_JOB_DIR', wrapper.directory)
  const inner = execute('fixture drawn run', {}, f.ws.root)
  return { wrapper, inner }
}

/** Takes the GPU at once, failing if anyone still holds it. */
function free(f: ReturnType<typeof setup>['f']) {
  return withGpu(f.ws, 'gpu', { signal: AbortSignal.timeout(2000) }, () => Promise.resolve('free'))
}

it("a run whose wrapper is cancelled while it waits for the GPU never starts, and holds nothing", async () => {
  const { f, directory } = setup()
  const gpu = await holdGpu()
  try {
    const { wrapper, inner } = innerRun(f)
    await until(gpuQueued)
    wrapper.finish('cancelled', null)
    await gpu.release()
    const result = await inner
    expect(result.error?.code).toBe('CANCELLED')
    expect(existsSync(join(f.ws.root, 'started'))).toBe(false)
    expect(leaseHolder(directory)).toBeNull()
    await expect(free(f)).resolves.toBe('free')
  } finally {
    await gpu.release()
  }
})

it('a run whose wrapper is cancelled while it takes its checkout back never starts, and holds nothing', async () => {
  const { f, directory } = setup()
  const gpu = await holdGpu()
  try {
    const { wrapper, inner } = innerRun(f)
    await until(gpuQueued)
    const merge = await claim(directory, 'merge')
    await gpu.release()
    await until(() => !gpuQueued())
    wrapper.finish('cancelled', null)
    const result = await inner
    expect(result.error?.code).toBe('CANCELLED')
    expect(existsSync(join(f.ws.root, 'started'))).toBe(false)
    merge.release()
    expect(leaseHolder(directory)).toBeNull()
    await expect(free(f)).resolves.toBe('free')
  } finally {
    await gpu.release()
  }
})
