// The same waits where the system's file watch says nothing: each still goes on, on its timer.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { cancelJob, Job, launchWorker, settledJob } from '../src/index.ts'
import { nextLook } from '../src/next-look.ts'
import { ownEnv } from '../src/own-env.ts'
import { caller, headless, hold, rootRun, scratch } from './admission-support.ts'
import { until } from './fixtures.ts'

vi.mock(import('../src/next-look.ts'), async (original) => {
  const own = await original()
  return {
    ...own,
    nextLook: vi.fn<typeof nextLook>((options) => own.nextLook({ ...options, watched: [] })),
  }
})

const closing: (() => void)[] = []
afterEach(() => {
  vi.clearAllMocks()
  for (const close of closing.splice(0)) close()
})

it.each([
  ['a wait for a job', settledJob],
  ['a cancel', cancelJob],
] as const)('%s goes on once the job settles', async (_what, wait) => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  const waiting = wait(ws, job.record.id, 600_000)
  job.finish('passed', null)
  expect(await waiting).toMatchObject({ state: 'passed' })
  expect(nextLook).toHaveBeenCalled()
})

it('a queued launch goes on once the one ahead lets go', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const ws = scratch()
  const inside = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' }, rest: { waitMs: 600_000 } })
  const first = hold(ws, rootRun('first', [headless()], inside))
  await first.ready
  const second = hold(ws, rootRun('second', [headless()], inside))
  await until(() => said.mock.calls.length > 0)
  await first.release()
  await second.ready
  await second.release()
  expect(nextLook).toHaveBeenCalled()
  said.mockRestore()
})

it('a launch goes on once its worker answers', async () => {
  const ws = scratch()
  mkdirSync(ws.state, { recursive: true })
  const script = join(ws.root, 'worker.ts')
  writeFileSync(
    script,
    `await Bun.write(process.argv[3] ?? '', '{"jobId":"told"}')\nawait Bun.sleep(600_000)`,
  )
  const { child, started } = await launchWorker({ ws, script, request: {}, env: ownEnv() })
  closing.push(() => {
    child.kill('SIGKILL')
  })
  expect(started).toMatchObject({ jobId: 'told' })
  expect(nextLook).toHaveBeenCalled()
})
