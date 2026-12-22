// An editor drawing on the GPU, which holds its slot until somebody closes it: no launch queues
// behind it, and it leaves a slot to the runs that end.
import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { afterEach, expect, it, vi } from 'vitest'

import { admit, gpuPool, poolStatus, type Caller, type Workspace } from '../src/index.ts'
import { ownEnv } from '../src/own-env.ts'
import { caller, hold, scratch, type Holding } from './admission-support.ts'
import { until } from './fixtures.ts'

const editors: ReturnType<typeof Bun.spawn>[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(editors.splice(0).map((editor) => closed(editor)))
})

async function closed(editor: ReturnType<typeof Bun.spawn>): Promise<void> {
  editor.kill('SIGKILL')
  await editor.exited
}

/**
 * A caller with a GPU lease of `slots`, which waits longer than the test may take.
 * @param slots - The lease's size.
 * @returns The caller.
 */
function sharing(slots: number): Caller {
  ownEnv()['ENGINE_RUNTIME_GPU_SLOTS'] = String(slots)
  return caller({
    env: { ENGINE_RUNTIME_GPU_SLOTS: String(slots) },
    rest: { waitMs: waitLimitMs },
  })
}

const turn = (ws: Workspace, inside: Caller, timed = false): Holding =>
  hold(ws, { operation: 'engine run', render: 'gpu', timed, engines: [], inside })

/**
 * Opens an editor on the GPU: a process that holds its slot until it is killed.
 * @param ws - Its checkout.
 * @param inside - The caller.
 * @returns The editor's process.
 */
async function openEditor(ws: Workspace, inside: Caller): Promise<ReturnType<typeof Bun.spawn>> {
  const run = {
    operation: 'editor',
    render: 'gpu',
    engines: [],
    holder: 'started',
    inside,
  } as const
  const { editor } = await admit(ws, run, () => {
    const opened = Bun.spawn(['sleep', '600'])
    editors.push(opened)
    return Promise.resolve({ pid: opened.pid, editor: opened })
  })
  return editor
}

const held = () => poolStatus(gpuPool()).holders.filter((each) => each.stale !== true).length

it('a timed run is refused at once while an editor draws, and drawn runs still share the lease', async () => {
  const ws = scratch()
  const inside = sharing(2)
  const editor = await openEditor(ws, inside)
  await expect(turn(ws, inside, true).ready).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    message: expect.stringMatching(/editor \(pid \d+.*editor stop/su) as unknown,
    details: { heldBy: [{ operation: 'editor', pid: editor.pid, checkout: ws.root }] },
  })
  const picture = turn(ws, inside)
  await picture.ready
  await picture.release()
  await closed(editor)
  const timed = turn(ws, inside, true)
  await timed.ready
  await timed.release()
})

it('a timed run already queued leaves the queue once an editor ahead of it starts to draw', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const ws = scratch()
  const inside = sharing(2)
  const pictures = [turn(ws, inside), turn(ws, inside)]
  await Promise.all(pictures.map((each) => each.ready))
  const editor = openEditor(ws, inside)
  await until(() => poolStatus(gpuPool()).waiting.length === 1)
  const timed = turn(ws, inside, true)
  await until(() => poolStatus(gpuPool()).waiting.length === 2)
  await pictures[0]?.release()
  await editor
  await expect(timed.ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(poolStatus(gpuPool()).waiting).toEqual([])
  await pictures[1]?.release()
})

it('a second editor is refused the last slot, which a drawn run may take', async () => {
  const ws = scratch()
  const inside = sharing(2)
  await openEditor(ws, inside)
  await expect(openEditor(ws, inside)).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  const picture = turn(ws, inside)
  await picture.ready
  await picture.release()
})

it('an editor takes a lease of one, where a drawn run is refused until it closes', async () => {
  const ws = scratch()
  const inside = sharing(1)
  const editor = await openEditor(ws, inside)
  await expect(turn(ws, inside).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  await closed(editor)
  await until(() => held() === 0)
  const picture = turn(ws, inside)
  await picture.ready
  await picture.release()
})
