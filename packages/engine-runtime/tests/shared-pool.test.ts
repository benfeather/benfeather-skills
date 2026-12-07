// The pools every tool and repository share: one engine slot pool a repository, whatever tool sizes
// it, and one GPU lease for the machine.
import { basename } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { gpuPool, poolStatus, repositoryPool, type Caller, type Workspace } from '../src/index.ts'
import { folderOf, repo as gitRepo } from '../src/testing.ts'
import { caller, headless, hold, rootRun, type CallRun } from './admission-support.ts'
import { checkout, until } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/**
 * A checkout closed after the test.
 * @param name - The checkout folder's name.
 * @returns The checkout.
 */
function repo(name?: string) {
  const made = checkout(name)
  closing.push(made.close)
  return made.ws
}

/**
 * A tool's root caller sizing the pool by `source`'s two slots, waiting `waitMs`.
 * @param source - Where its pool's size comes from.
 * @param waitMs - Its wait's limit.
 * @returns The caller.
 */
const tool = (source: string, waitMs = 60_000): Caller => ({
  ...caller({ rest: { waitMs } }),
  env: { GODOT_DEV_GPU_SLOTS: '2', GODOT_DEV_MEMORY_BUDGET_GB: '8' },
  slots: { slots: 2, source },
})

/**
 * A turn on the GPU for `operation` in `inside`: the whole lease when timed.
 * @param operation - The run's operation.
 * @param inside - The caller or admission it runs inside.
 * @param timed - Whether it waits a bounded time.
 * @returns The run.
 */
const gpuTurn = (operation: string, inside: CallRun['inside'], timed = false): CallRun => ({
  ...rootRun(operation, [], inside),
  render: 'gpu',
  timed,
})

/**
 * Holds `run` in `ws` until released, once granted.
 * @param ws - The checkout.
 * @param run - The run.
 * @returns The holding, granted.
 */
async function held(ws: Workspace, run: CallRun) {
  const holding = hold(ws, run)
  await holding.ready
  return holding
}

it("two tools' pools of one repository are one pool: a Blender run waits behind a Godot run", async () => {
  const ws = repo()
  const godot = repositoryPool(ws, { slots: 2, source: 'engine.slots' })
  const blender = repositoryPool(ws, { slots: 2, source: 'BLENDER_DEV_SLOTS' })
  expect(blender.directory).toBe(godot.directory)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const test = await held(ws, rootRun('test', [headless(), headless()], tool('engine.slots')))
  const waiting = hold(ws, rootRun('blender-dev run', [headless()], tool('BLENDER_DEV_SLOTS')))
  await until(() => poolStatus(godot).waiting.length === 1)
  expect(waiting.granted()).toBe(false)
  const notice = String(said.mock.calls[0]?.[0])
  expect(notice).toContain('blender-dev run: waiting up to')
  expect(notice).toContain(
    `for 1 of the 2 engine slots, which test (pid ${String(process.pid)}, since`,
  )
  expect(notice).toContain('in the main checkout: 2 hold')
  await test.release()
  await waiting.ready
  await waiting.release()
  expect(poolStatus(blender).held).toBe(0)
})

it("a project in a subfolder shares its repository's pool with a tool at the root, in every checkout", () => {
  const r = gitRepo({ 'game/project.godot': '' })
  r.git(['worktree', 'add', '-q', '-b', 'side', '.tmp/side'])
  const blender = repositoryPool(folderOf(r, '.'), { slots: 2, source: 'BLENDER_DEV_SLOTS' })
  for (const godot of [folderOf(r, 'game'), folderOf(r, '.tmp/side/game')]) {
    const pool = repositoryPool(godot, { slots: 2, source: 'engine.slots' })
    expect(pool.directory).toBe(blender.directory)
  }
})

it('the GPU lease is one across repositories and tools: a timed run waits behind a picture and names its holder', async () => {
  const pests = repo('pests')
  const other = repo('other')
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const sheet = await held(pests, gpuTurn('blender-dev sheet', tool('BLENDER_DEV_SLOTS')))
  const scenario = hold(other, gpuTurn('scenario run', tool('engine.slots'), true))
  await until(() => poolStatus(gpuPool()).waiting.length === 1)
  expect(scenario.granted()).toBe(false)
  const message = String(said.mock.calls.at(-1)?.[0])
  expect(message).toMatch(/^scenario run: waiting .* for the GPU, which blender-dev sheet \(pid/u)
  expect(message).toContain(basename(pests.root))
  await sheet.release()
  await scenario.ready
  await scenario.release()
})

it('two runs that make pictures draw on the card at once', async () => {
  const pests = repo('pests')
  const other = repo('other')
  const sheet = await held(pests, gpuTurn('blender-dev sheet', tool('BLENDER_DEV_SLOTS')))
  const shot = await held(other, gpuTurn('scene shot', tool('engine.slots', 0)))
  expect(poolStatus(gpuPool()).held).toBe(2)
  await Promise.all([shot.release(), sheet.release()])
})

it('a GPU run inside an engine slot without the GPU fails GPU_NOT_INHERITED at once, naming the slot holder', async () => {
  const ws = repo()
  const wrapper = await held(ws, rootRun('render run', [headless()], tool('engine.slots')))
  const nested = hold(ws, gpuTurn('blender-dev run', await wrapper.ready))
  await expect(nested.ready).rejects.toMatchObject({
    code: 'GPU_NOT_INHERITED',
    message: expect.stringMatching(
      /^blender-dev run draws on the GPU inside render run/u,
    ) as unknown,
    details: { heldBy: [{ operation: 'render run' }] },
  })
  expect(poolStatus(gpuPool()).waiting).toHaveLength(0)
  await wrapper.release()
})

it('a GPU run inside an engine slot taken under the GPU inherits the GPU', async () => {
  const ws = repo()
  const gpu = await held(ws, gpuTurn('render run', tool('engine.slots')))
  const slot = await held(ws, rootRun('render run', [headless()], await gpu.ready))
  const nested = await held(ws, gpuTurn('engine run', await slot.ready))
  expect(poolStatus(gpuPool()).held).toBe(1)
  await nested.release()
  await slot.release()
  await gpu.release()
})

it('a run that does not draw on the card takes no lease', async () => {
  const ws = repo()
  const run = await held(ws, rootRun('engine run', [headless()], tool('engine.slots')))
  expect(poolStatus(gpuPool()).held).toBe(0)
  await run.release()
})
