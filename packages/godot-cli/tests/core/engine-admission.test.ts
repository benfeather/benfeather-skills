// A godot-cli turn on the GPU (withTurn) against what it runs inside: a parent holding the GPU, one
// holding engine slots or the checkout lease without it, and cancels while it waits.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { admit, gpuPool, readOwner } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { claim } from '../../src/core/claim.ts'
import { engineCaller, withTurn, type AdmissionContext } from '../../src/core/engine-admission.ts'
import { leaseHolder } from '../../src/core/locks.ts'
import {
  headlessEngine,
  holdAdmission,
  holdGpu,
  holdTurn,
  rootContext,
  type Held,
} from '../support/admissions.ts'
import { innerDrawnRun } from '../support/drawn-run.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => {
  // oxlint-disable-next-line eslint/no-await-in-loop -- cleanups run one at a time, newest first
  for (const close of cleanup.splice(0).toReversed()) await close()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return { f, directory: join(f.ws.state, 'locks/workspace') }
}

/**
 * Holds `holding` until the test ends, released then if the test did not.
 * @param holding - The holding.
 * @returns The held.
 */
async function kept(holding: Promise<Held>): Promise<Held> {
  const held = await holding
  cleanup.push(held.release)
  return held
}

/**
 * Resolves once `ready` holds, polling, or fails after five seconds.
 * @param ready - Whether it is ready.
 */
async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/**
 * Whether anyone waits in the machine's GPU queue.
 * @returns Whether anyone waits in the machine's GPU queue.
 */
function gpuQueued(): boolean {
  const waiting = join(gpuPool().directory, 'waiting')
  return existsSync(waiting) && readdirSync(waiting).length > 0
}

/**
 * Draws on the GPU in a turn of `ctx`, refusing to wait more than 300 ms for it: a run that waited
 * rather than fail fast is stopped, so its test fails on the abort, not on its own timeout.
 * @param ctx - The operation's context.
 * @param action - The action.
 * @returns The t.
 */
function drawBriefly<T>(ctx: AdmissionContext, action: () => Promise<T>): Promise<T> {
  return withTurn(
    { ...ctx, signal: AbortSignal.timeout(300) },
    { operation: 'engine run', render: 'gpu' },
    action,
  )
}

it('an own-lease run under a parent holding the GPU (render run --mode gpu, then engine run --render gpu) draws at once, holding its lease', async () => {
  const { f, directory } = setup()
  const gpu = await kept(holdGpu(fixture().ws))
  const checkout = await claim(directory, 'engine run')
  const token = readOwner(directory)?.token
  const setDown = vi.spyOn(checkout, 'setDown')
  const drawn = await drawBriefly(rootContext(f.ws, { env: gpu.held.env, checkout }), () =>
    Promise.resolve(readOwner(directory)?.token),
  )
  expect(setDown).not.toHaveBeenCalled()
  expect(drawn).toBe(token)
  checkout.release()
})

it('an own-lease run under a parent holding a Godot slot but no GPU (render run in software) fails at once, setting nothing down', async () => {
  const { f, directory } = setup()
  await kept(holdGpu(fixture().ws))
  const wrapper = await kept(
    holdAdmission(f.ws, { operation: 'render run', engines: headlessEngine(f.ws) }),
  )
  const checkout = await claim(directory, 'engine run')
  const token = readOwner(directory)?.token
  const setDown = vi.spyOn(checkout, 'setDown')
  const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
  await expect(
    drawBriefly(rootContext(f.ws, { env: wrapper.held.env, checkout }), action),
  ).rejects.toMatchObject({
    code: 'GPU_NOT_INHERITED',
    details: {
      refused: 'the GPU',
      heldBy: [expect.objectContaining({ operation: 'render run' })],
      instead: expect.stringMatching(/render run --mode gpu, network run --mode gpu/u) as unknown,
    },
  })
  expect(setDown).not.toHaveBeenCalled()
  expect(action).not.toHaveBeenCalled()
  expect(readOwner(directory)?.token).toBe(token)
  checkout.release()
})

it('an exclusive child given the checkout lease by its parent (engine run under an extension operation) fails at once, the lease kept', async () => {
  const { f, directory } = setup()
  const parent = await kept(holdTurn(f.ws, directory))
  const token = readOwner(directory)?.token
  await kept(holdGpu(fixture().ws))
  vi.stubEnv('ENGINE_RUNTIME_ADMISSION', parent.held.env['ENGINE_RUNTIME_ADMISSION'])
  const child = await claim(directory, 'engine run')
  vi.unstubAllEnvs()
  expect(child.handedOver).toBe(true)
  const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
  await expect(
    drawBriefly(rootContext(f.ws, { env: parent.held.env, checkout: child }), action),
  ).rejects.toMatchObject({
    code: 'GPU_NOT_INHERITED',
    details: { heldBy: [expect.objectContaining({ operation: 'hive census' })] },
  })
  expect(action).not.toHaveBeenCalled()
  expect(readOwner(directory)?.token).toBe(token)
})

it('a child given the checkout lease by its parent, whose admission ends before it starts, is refused while another agent holds the checkout (INVALID_ARGUMENT)', async () => {
  const { f, directory } = setup()
  const parent = await holdTurn(f.ws, directory)
  vi.stubEnv('ENGINE_RUNTIME_ADMISSION', parent.held.env['ENGINE_RUNTIME_ADMISSION'])
  const child = await claim(directory, 'engine run')
  vi.unstubAllEnvs()
  expect(child.handedOver).toBe(true)
  await parent.release()
  const other = await claim(directory, 'scenario run')
  cleanup.push(other.release)
  const token = readOwner(directory)?.token
  const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
  await expect(
    withTurn(
      rootContext(f.ws, { env: parent.held.env, checkout: child }),
      { operation: 'engine run' },
      action,
    ),
  ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
  expect(action).not.toHaveBeenCalled()
  expect(readOwner(directory)?.token).toBe(token)
})

it('a run whose environment names an admission that has ended waits for the GPU as a root run', async () => {
  const { f, directory } = setup()
  const gone = await holdTurn(f.ws, directory)
  await gone.release()
  const gpu = await kept(holdGpu(fixture().ws))
  const drawing = withTurn(
    rootContext(f.ws, { env: gone.held.env }),
    { operation: 'engine run', render: 'gpu' },
    () => Promise.resolve('drawn'),
  )
  await until(gpuQueued)
  expect(leaseHolder(directory)).toBeNull()
  await gpu.release()
  await expect(drawing).resolves.toBe('drawn')
})

it('a run cancelled while it waits for the GPU ends holding neither lease', async () => {
  const { f, directory } = setup()
  const checkout = await claim(directory, 'scenario run')
  await kept(holdGpu(fixture().ws))
  const stop = new AbortController()
  const drawing = withTurn(
    rootContext(f.ws, { checkout, signal: stop.signal }),
    { operation: 'scenario run', render: 'gpu' },
    () => Promise.resolve(),
  )
  await until(gpuQueued)
  expect(leaseHolder(directory)).toBeNull()
  stop.abort()
  await expect(drawing).rejects.toHaveProperty('name')
  checkout.release()
  expect(leaseHolder(directory)).toBeNull()
  expect(gpuQueued()).toBe(false)
})

/**
 * Takes the whole GPU and an engine slot at once, failing if anyone still holds either.
 * @returns What it gives.
 */
function free() {
  const { f } = setup()
  return admit(
    f.ws,
    {
      operation: 'probe',
      render: 'gpu',
      timed: true,
      engines: headlessEngine(f.ws),
      inside: engineCaller(rootContext(f.ws, { signal: AbortSignal.timeout(2000) })),
    },
    () => Promise.resolve('free'),
  )
}

it('a run whose wrapper is cancelled while it waits for the GPU never starts, and holds nothing', async () => {
  const { f, directory } = setup()
  const gpu = await kept(holdGpu(fixture().ws))
  const { wrapper, inner } = innerDrawnRun(f.ws)
  await until(gpuQueued)
  wrapper.finish('cancelled', null)
  await gpu.release()
  const result = await inner
  expect(result.error?.code).toBe('CANCELLED')
  expect(existsSync(join(f.ws.root, 'started'))).toBe(false)
  expect(leaseHolder(directory)).toBeNull()
  await expect(free()).resolves.toBe('free')
})

it('a run whose wrapper is cancelled while it takes its checkout back never starts, and holds nothing', async () => {
  const { f, directory } = setup()
  const gpu = await kept(holdGpu(fixture().ws))
  const { wrapper, inner } = innerDrawnRun(f.ws)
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
  await expect(free()).resolves.toBe('free')
})
