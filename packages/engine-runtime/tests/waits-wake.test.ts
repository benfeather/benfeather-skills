// The waits an agent meets go on at their event. Their timers stand still, so nothing but the event
// ends one.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  atomicJson,
  cancelJob,
  Job,
  launchWorker,
  repositoryPool,
  settledJob,
} from '../src/index.ts'
import { ownEnv } from '../src/own-env.ts'
import { watchReady } from '../src/testing.ts'
import { caller, headless, hold, rootRun, scratch } from './admission-support.ts'
import { until } from './fixtures.ts'

const closing: (() => void)[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

it.each([
  ['a wait for a job', settledJob],
  ['a cancel', cancelJob],
] as const)('%s goes on as the job settles', async (_what, wait) => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  const waiting = wait(ws, job.record.id, 600_000)
  await watchReady(job.directory)
  job.finish('passed', null)
  expect(await waiting).toMatchObject({ state: 'passed' })
})

it('the first launch in the queue goes on as the one it waits for lets go', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const ws = scratch()
  const inside = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' }, rest: { waitMs: 600_000 } })
  const first = hold(ws, rootRun('first', [headless()], inside))
  await first.ready
  const second = hold(ws, rootRun('second', [headless()], inside))
  await until(() => said.mock.calls.length > 0)
  await watchReady(join(repositoryPool(ws).directory, 'holders'))
  await first.release()
  await second.ready
  await expect(second.release()).resolves.not.toThrow()
})

it('a launch goes on once its worker answers, or ends without an answer', async () => {
  const ws = scratch()
  mkdirSync(join(ws.state, 'requests'), { recursive: true })
  const script = join(ws.root, 'worker.ts')
  // It answers once told to, by when the watch hears of it.
  const told = join(ws.root, 'told')
  writeFileSync(
    script,
    `import { existsSync, renameSync, writeFileSync } from 'node:fs'
while (!existsSync(${JSON.stringify(told)})) await Bun.sleep(5)
const [, , , marker = ''] = process.argv
writeFileSync(marker + '.tmp', '{"jobId":"told"}')
renameSync(marker + '.tmp', marker)
await Bun.sleep(600_000)`,
  )
  const launching = launchWorker({ ws, script, request: {}, env: ownEnv() })
  await watchReady(join(ws.state, 'requests'))
  atomicJson(told, {})
  const { child, started } = await launching
  closing.push(() => {
    child.kill('SIGKILL')
  })
  expect(started).toMatchObject({ jobId: 'told' })
  writeFileSync(script, "process.kill(process.pid, 'SIGKILL')")
  expect(await launchWorker({ ws, script, request: {}, env: ownEnv() })).toMatchObject({
    started: null,
  })
})
