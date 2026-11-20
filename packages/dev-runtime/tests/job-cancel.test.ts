import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { atomicJson, cancelJob, Job, jobVariable, run } from '../src/index.ts'
import { cancelRequest } from '../src/cancel-request.ts'
import { checkout } from './fixtures.ts'
import { foreignJob } from './foreign-job.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

it("a run in a job whose cancel request is already written never starts", async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const job = new Job(ws, 'render', {})
  const started = join(ws.root, 'started')
  atomicJson(cancelRequest(job.directory), {})
  const running = run(['touch', started], { cwd: ws.root, env: { [jobVariable]: job.directory } })
  await expect(running).rejects.toMatchObject({ code: 'CANCELLED' })
  job.finish('failed', null)
  expect(existsSync(started)).toBe(false)
})

it('a cancel of a job whose owner runs in another pid namespace says it is unverified', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const { id } = foreignJob(ws)
  const cancelled = await cancelJob(ws, id, 0)
  expect(cancelled).toMatchObject({ state: 'running', unverified: { owner: true } })
})
