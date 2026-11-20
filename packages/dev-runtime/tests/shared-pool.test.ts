import { basename } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { gpuPool, poolStatus, repositoryPool, takeSlots, withGpu } from '../src/index.ts'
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

it('the GPU lease is one across repositories and tools, and a waiter names its holder', async () => {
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
  const scenario = withGpu(other, 'gpu', { operation: 'scenario run' }, () => {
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

it('a run that does not draw on the card takes no lease', async () => {
  const ws = repo()
  const seen = await withGpu(ws, 'cpu', { env: { KEEP: '1' } }, (env) =>
    Promise.resolve({ env, held: poolStatus(gpuPool()).held }),
  )
  expect(seen).toEqual({ env: { KEEP: '1' }, held: 0 })
})
