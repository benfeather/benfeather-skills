// A worktree's editor drawn on the GPU: the driver it draws with, the slot of the GPU lease it holds
// until it ends however it ends, and what it does when it can't have one or falls back to software.
import { readFileSync } from 'node:fs'

import { afterEach, expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { editorPids } from '../../src/core/editors.ts'
import { editorProject } from '../support/editor-project.ts'
import { likeLinux, testLimitMs, unhurriedS, until } from '../support/fixtures.ts'
import { editorPid, gpuHolders, gpuWorktree, type EditorWorktree } from '../support/gpu-editor.ts'
import { gpuQueued, holdGpu } from '../support/gpu-runs.ts'
import { inProcess } from '../support/in-process.ts'

// A test that runs as on Linux (likeLinux) still finds its editors among this machine's processes
vi.mock('../../src/core/process-table.ts', async (load) => {
  const { machineProcesses } = await import('../support/machine-processes.ts')
  return machineProcesses(load)
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const later = (close: () => void) => {
  cleanup.push(close)
}
const worktree = (renderer: string, main = editorProject(later)): EditorWorktree =>
  gpuWorktree(main, renderer, later)

const gpu = 'Vulkan 1.4.325 - Forward+ - Using Device #0: NVIDIA - NVIDIA GeForce RTX 4080'
const llvmpipe = 'Vulkan 1.4.318 - Forward+ - Using Device #0: Unknown - llvmpipe (LLVM 21.1.2)'
const onGpu = { render: 'gpu' }

likeLinux(
  'an editor asked to draw on the GPU gets its driver on a private display and a slot, given back on stop',
  async () => {
    const { f, root, op } = worktree(gpu)
    const started = await op('start', onGpu, { DISPLAY: ':human' })
    expect(started.error).toBeNull()
    expect(started.data).toMatchObject({
      renderer: gpu,
      started: { display: expect.stringMatching(/^:\d+$/u) as unknown },
    })
    const driver = f.env()['GODOT_CLI_VULKAN_GPU'] ?? ''
    expect(readFileSync(f.godotLog, 'utf8')).toContain(
      `driver ${String(editorPid(started))} ${driver}\n`,
    )
    expect(gpuHolders()).toEqual([{ operation: 'editor', checkout: root }])
    expect((await op('status')).data).toMatchObject({ renderer: gpu })
    expect((await op('start', onGpu)).data).toMatchObject({ running: true, renderer: gpu })
    expect((await op('stop', { grace: 5 })).error).toBeNull()
    await until(() => gpuHolders().length === 0)
    expect((await op('status')).data).toMatchObject({ pids: [], renderer: null })
  },
  testLimitMs,
)

likeLinux(
  'a killed editor gives its slot back, and a restart draws on the GPU again',
  async () => {
    const { root, op } = worktree(gpu)
    const started = await op('start', onGpu)
    process.kill(editorPid(started), 'SIGKILL')
    await until(() => gpuHolders().length === 0)
    const restarted = await op('restart', { timeout: unhurriedS, grace: 5 })
    expect(restarted.data).toMatchObject({ renderer: gpu })
    expect(gpuHolders()).toEqual([{ operation: 'editor', checkout: root }])
  },
  testLimitMs,
)

likeLinux(
  'an editor that falls back to software is closed and refused, and holds nothing',
  async () => {
    const { root, op } = worktree(llvmpipe)
    const refused = await op('start', onGpu)
    expect(refused.error).toMatchObject({
      code: 'RENDERER_UNAVAILABLE',
      message: expect.stringContaining('llvmpipe') as unknown,
    })
    await until(() => gpuHolders().length === 0)
    expect(editorPids(workspace(root))).toEqual([])
    expect((await op('stop')).data).toMatchObject({ display: { stopped: false } })
  },
  testLimitMs,
)

likeLinux(
  'an editor waits its turn for a slot, which spends none of its timeout, or gives up and leaves no display',
  async () => {
    const { root, op } = worktree(gpu)
    const drawn = await holdGpu()
    const busy = await op('start', onGpu, { ENGINE_RUNTIME_SLOT_WAIT: '0' })
    expect(busy.error).toMatchObject({ code: 'RESOURCE_BUSY' })
    expect(editorPids(workspace(root))).toEqual([])
    expect((await op('stop')).data).toMatchObject({ display: { stopped: false } })
    const waiting = op('start', onGpu, { ENGINE_RUNTIME_SLOT_WAIT: String(unhurriedS) })
    await until(await gpuQueued())
    await drawn.release()
    expect((await waiting).error).toBeNull()
    expect(gpuHolders()).toEqual([{ operation: 'editor', checkout: root }])
  },
  testLimitMs,
)

likeLinux(
  'an editor opened while another start waited for the GPU keeps its display when that start fails',
  async () => {
    const { root, op } = worktree(llvmpipe)
    const drawn = await holdGpu()
    const waiting = op('start', onGpu, { ENGINE_RUNTIME_SLOT_WAIT: String(unhurriedS) })
    await until(await gpuQueued())
    expect((await op('start')).data).toMatchObject({ renderer: llvmpipe })
    await drawn.release()
    expect((await waiting).error).toMatchObject({ code: 'PROCESS_ALREADY_RUNNING' })
    expect(editorPids(workspace(root))).toHaveLength(1)
    expect((await op('stop')).data).toMatchObject({ display: { stopped: true } })
    expect(gpuHolders()).toEqual([])
  },
  testLimitMs,
)

likeLinux(
  "a second worktree's editor is refused the GPU at once while the first draws, and opens in software",
  async () => {
    const main = editorProject(later)
    const [first, second] = [worktree(gpu, main), worktree(llvmpipe, main)]
    expect((await first.op('start', onGpu)).error).toBeNull()
    const wait = { ENGINE_RUNTIME_SLOT_WAIT: 'Infinity' }
    expect((await second.op('start', onGpu, wait)).error).toMatchObject({
      code: 'RESOURCE_BUSY',
      message: expect.stringContaining('editor stop') as unknown,
    })
    expect((await second.op('start')).data).toMatchObject({ renderer: llvmpipe })
    expect(gpuHolders()).toEqual([{ operation: 'editor', checkout: first.root }])
    expect((await second.op('start', onGpu)).error).toMatchObject({ code: 'EDITOR_ALREADY_OPEN' })
  },
  testLimitMs,
)

likeLinux(
  'an editor whose project prints no header opens, its renderer unknown',
  async () => {
    const { op } = worktree('')
    const started = await op('start', onGpu)
    expect(started.error).toBeNull()
    expect(started.data).toMatchObject({ renderer: null })
  },
  testLimitMs,
)

it('the GPU is refused to the main checkout, whose editor draws on the desktop', async () => {
  const { root, f } = editorProject(later)
  const refused = await inProcess(root, 'editor start', onGpu, f.env())
  expect(refused.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
  expect(gpuHolders()).toEqual([])
})
