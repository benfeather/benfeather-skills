import { basename } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { gpuPool, poolStatus, repositoryPool, takeSlots, withGpu, withSlots } from '../src/index.ts'
import { checkout, until } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/** A checkout closed after the test. */
function repo(name?: string) {
  const made = checkout(name)
  closing.push(made.close)
  return made.ws
}

it("two tools' pools of one repository are one pool: a Blender run waits behind a Godot run", async () => {
  const ws = repo()
  const godot = repositoryPool(ws, { slots: 2, source: 'engine.slots' })
  const blender = repositoryPool(ws, { slots: 2, source: 'BLENDER_DEV_SLOTS' })
  expect(blender.directory).toBe(godot.directory)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const held = await takeSlots(ws, 2, { operation: 'test', pool: godot })
  let granted = false
  const waiting = (async () => {
    const grant = await takeSlots(ws, 1, { operation: 'blender-dev run', pool: blender })
    granted = true
    return grant
  })()
  await until(() => poolStatus(godot).waiting.length === 1)
  expect(granted).toBe(false)
  const notice = String(said.mock.calls[0]?.[0])
  expect(notice).toContain('blender-dev run: waiting up to')
  expect(notice).toContain(
    `for 1 of the 2 engine slots, which test (pid ${String(process.pid)}, since`,
  )
  expect(notice).toContain('in the main checkout: 2 hold')
  held.release()
  ;(await waiting).release()
  expect(poolStatus(blender).held).toBe(0)
})

it('the GPU lease is one across repositories and tools: a timed run waits behind a picture and names its holder', async () => {
  const pests = repo('pests')
  const other = repo('other')
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  let release = () => {}
  let holding = false
  const sheet = withGpu(pests, 'gpu', { operation: 'blender-dev sheet' }, () => {
    holding = true
    return new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await until(() => holding)
  let drew = false
  const scenario = withGpu(other, 'gpu', { operation: 'scenario run', timed: true }, () => {
    drew = true
    return Promise.resolve()
  })
  await until(() => poolStatus(gpuPool()).waiting.length === 1)
  expect(drew).toBe(false)
  const message = String(said.mock.calls.at(-1)?.[0])
  expect(message).toMatch(/^scenario run: waiting .* for the GPU, which blender-dev sheet \(pid/u)
  expect(message).toContain(basename(pests.root))
  release()
  await sheet
  await scenario
  expect(drew).toBe(true)
})

it('two runs that make pictures draw on the card at once', async () => {
  const pests = repo('pests')
  const other = repo('other')
  let release = () => {}
  let holding = false
  const sheet = withGpu(pests, 'gpu', { operation: 'blender-dev sheet' }, () => {
    holding = true
    return new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await until(() => holding)
  const shot = await withGpu(other, 'gpu', { operation: 'scene shot', waitMs: 0 }, () =>
    Promise.resolve(poolStatus(gpuPool()).held),
  )
  expect(shot).toBe(2)
  release()
  await sheet
})

it('a timed run inside a holder shares its grant rather than take a second slot', async () => {
  const ws = repo()
  const nested = await withGpu(ws, 'gpu', { operation: 'scenario run' }, (env) =>
    withGpu(ws, 'gpu', { env, timed: true, waitMs: 0 }, () =>
      Promise.resolve(poolStatus(gpuPool()).held),
    ),
  )
  expect(nested).toBe(1)
})

it('a GPU run inside an engine slot without the GPU fails GPU_NOT_INHERITED at once, naming the slot holder', async () => {
  const ws = repo()
  const action = vi.fn<() => Promise<void>>(() => Promise.resolve())
  const nested = withSlots(ws, 1, { pool: repositoryPool(ws), operation: 'render run' }, (env) =>
    withGpu(ws, 'gpu', { env, operation: 'blender-dev run' }, action),
  )
  await expect(nested).rejects.toMatchObject({
    code: 'GPU_NOT_INHERITED',
    message: expect.stringMatching(
      /^blender-dev run draws on the GPU .*\(render run, pid \d+/u,
    ) as unknown,
  })
  expect(action).not.toHaveBeenCalled()
  expect(poolStatus(gpuPool()).waiting).toHaveLength(0)
})

it('a GPU run inside an engine slot taken under the GPU inherits the GPU', async () => {
  const ws = repo()
  const held = await withGpu(ws, 'gpu', { operation: 'render run' }, async (gpuEnv) => {
    const slot = await takeSlots(ws, 1, { env: gpuEnv, pool: repositoryPool(ws) })
    try {
      const env = { ...gpuEnv, ...slot.env }
      return await withGpu(ws, 'gpu', { env, waitMs: 0 }, () =>
        Promise.resolve(poolStatus(gpuPool()).held),
      )
    } finally {
      slot.release()
    }
  })
  expect(held).toBe(1)
})

it('a run that does not draw on the card takes no lease', async () => {
  const ws = repo()
  const seen = await withGpu(ws, 'cpu', { env: { KEEP: '1' } }, (env) =>
    Promise.resolve({ env, held: poolStatus(gpuPool()).held }),
  )
  expect(seen).toEqual({ env: { KEEP: '1' }, held: 0 })
})
