// A run that reads its checkout only once admitted, queued for engine slots: its checkout lease is
// free meanwhile, and no order of waits between it and the lease's next holder can deadlock.
import { expect, it } from 'vitest'

import type { Caller, CheckoutLease } from '../src/admission-types.ts'
import { admit, poolStatus, repositoryPool, ToolError, type Workspace } from '../src/index.ts'
import { machineLimits } from '../src/machine-config.ts'
import { caller, headless, hold, pools, rootRun, scratch } from './admission-support.ts'

const env = { ENGINE_RUNTIME_SLOTS: '1' }

/**
 * One checkout's lease in memory.
 * @returns Who holds it, and each holder's own handle on it.
 */
function checkoutLease() {
  let holder: string | undefined
  const take = async (name: string, waitMs = Number.POSITIVE_INFINITY): Promise<void> => {
    const deadline = performance.now() + waitMs
    const isTaken = () => holder !== undefined && holder !== name
    while (isTaken()) {
      if (performance.now() >= deadline)
        throw new ToolError('RESOURCE_BUSY', 'Another run holds it.')
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await Bun.sleep(1)
    }
    holder = name
  }
  const drop = (name: string) => {
    if (holder === name) holder = undefined
  }
  const handle = (name: string): CheckoutLease => ({
    setDown: () => {
      drop(name)
    },
    takeBack: ({ waitMs } = {}) => take(name, waitMs),
  })
  return { holder: () => holder, take, drop, handle }
}

const callerOf = (checkout: CheckoutLease): Caller =>
  caller({ env, rest: { checkout, waitMs: 10_000 } })

const slotsOf = (ws: Workspace) =>
  poolStatus(repositoryPool(ws, { root: pools(), limits: machineLimits(env) }))

async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 1000 && !ready(); i++) await Bun.sleep(2)
  expect(ready()).toBe(true)
}

const reader = (inside: Caller) => ({
  ...rootRun('scene views', [headless()], inside),
  readsWhenAdmitted: true,
})

it('sets its checkout lease down while it queues for a slot, and holds both once it runs', async () => {
  const ws = scratch()
  const lease = checkoutLease()
  const busy = hold(ws, rootRun('bake', [headless()], caller({ env })))
  await busy.ready
  await lease.take('views')
  const run = admit(ws, reader(callerOf(lease.handle('views'))), () =>
    Promise.resolve({ holder: lease.holder(), slots: slotsOf(ws).held }),
  )
  await until(() => slotsOf(ws).waiting.length === 1)
  expect(lease.holder()).toBeUndefined()
  await busy.release()
  await expect(run).resolves.toEqual({ holder: 'views', slots: 1 })
})

it('gives its slot back to the run that took the checkout meanwhile and queues for that slot', async () => {
  const ws = scratch()
  const lease = checkoutLease()
  const order: string[] = []
  const busy = hold(ws, rootRun('bake', [headless()], caller({ env })))
  await busy.ready
  await lease.take('views')
  const views = admit(ws, reader(callerOf(lease.handle('views'))), () => {
    order.push(`views, ${lease.holder() ?? 'nobody'} holding the checkout`)
    return Promise.resolve()
  })
  await until(() => slotsOf(ws).waiting.length === 1)
  // The gate holds the checkout throughout, as it read the tree before its engine.
  await lease.take('verify')
  const gate = admit(ws, rootRun('verify', [headless()], callerOf(lease.handle('verify'))), () => {
    order.push('verify')
    return Promise.resolve()
  })
  await until(() => slotsOf(ws).waiting.length === 2)
  await busy.release()
  await gate
  lease.drop('verify')
  await views
  expect(order).toEqual(['verify', 'views, views holding the checkout'])
  expect(slotsOf(ws)).toMatchObject({ held: 0, waiting: [] })
})

it('keeps its checkout lease throughout when a slot is free', async () => {
  const ws = scratch()
  const lease = checkoutLease()
  await lease.take('views')
  let downs = 0
  const handle = lease.handle('views')
  const counted = {
    ...handle,
    setDown: () => {
      downs++
      handle.setDown()
    },
  }
  await admit(ws, reader(callerOf(counted)), () => Promise.resolve())
  expect(downs).toBe(0)
})

it('gives its slot back when its checkout lease fails for good', async () => {
  const ws = scratch()
  const busy = hold(ws, rootRun('bake', [headless()], caller({ env })))
  await busy.ready
  const broken: CheckoutLease = {
    setDown: () => {},
    takeBack: () => Promise.reject(new Error('lease lost')),
  }
  const run = admit(ws, reader(callerOf(broken)), () => Promise.resolve())
  await until(() => slotsOf(ws).waiting.length === 1)
  await Promise.all([busy.release(), expect(run).rejects.toThrow('lease lost')])
  expect(slotsOf(ws).held).toBe(0)
})

it('leaves its checkout free from the GPU queue to its launch, which holds it again', async () => {
  const ws = scratch()
  const lease = checkoutLease()
  const gpu = { operation: 'render run', render: 'gpu', timed: true, engines: [] } as const
  const drawing = hold(ws, { ...gpu, inside: caller({ env }) })
  await drawing.ready
  await lease.take('views')
  const run = admit(ws, { ...reader(callerOf(lease.handle('views'))), render: 'gpu' }, () =>
    Promise.resolve(lease.holder()),
  )
  await until(() => lease.holder() === undefined)
  await drawing.release()
  await expect(run).resolves.toBe('views')
})
