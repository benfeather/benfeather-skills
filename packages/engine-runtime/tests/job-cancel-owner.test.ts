import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { cancelJob, Job } from '../src/index.ts'
import { readJson } from '../src/json-file.ts'
import { processRecord } from '../src/process-record.ts'
import { checkout } from './fixtures.ts'
import { elsewhere } from './foreign-job.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

function scratch() {
  const { ws, close } = checkout()
  closing.push(close)
  return ws
}

/**
 * A job recorded as run by a dedicated job worker, which `sleep` stands in for.
 * @returns The job.
 */
function dedicatedJob() {
  const ws = scratch()
  const worker = Bun.spawn(['sleep', '30'])
  closing.push(() => {
    worker.kill('SIGKILL')
  })
  const job = new Job(ws, 'render', {})
  job.finish('passed', null)
  const path = join(job.directory, 'job.json')
  const record = readJson<object>(path)
  const owner = { ...processRecord(worker.pid), dedicated: true }
  writeFileSync(path, JSON.stringify({ ...record, ...owner, state: 'running', finishedAt: null }))
  return { ws, id: job.record.id, worker }
}

/**
 * process.kill, but SIGTERM fails with `code`.
 * @param code - The error's code.
 */
function termFails(code: string) {
  const kill = process.kill.bind(process)
  vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
    if (signal === 'SIGTERM') throw Object.assign(new Error(`kill ${code}`), { code })
    return kill(pid, signal)
  })
}

it('a cancel of a settled job returns it at once, naming its unseen groups unverified', async () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  const children = join(job.directory, 'children')
  mkdirSync(children, { recursive: true })
  const unseen = { pid: 4242, identity: 'x', pgid: 4242, active: true, namespace: elsewhere }
  writeFileSync(join(children, '4242.json'), JSON.stringify(unseen))
  writeFileSync(join(children, '1.json'), JSON.stringify({ ...unseen, pid: 1, active: false }))
  job.finish('passed', null)
  expect(await cancelJob(ws, job.record.id)).toMatchObject({
    state: 'passed',
    unverified: { owner: false, children: [4242] },
  })
})

it('a cancel of a job running in this process cancels it without a signal', async () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  await cancelJob(ws, job.record.id, 0)
  expect(job.signal.aborted).toBe(true)
  job.finish('failed', null)
})

it("a cancel of a dedicated job worker's job sends the worker SIGTERM", async () => {
  const { ws, id, worker } = dedicatedJob()
  await cancelJob(ws, id, 0)
  await worker.exited
  expect(worker.signalCode).toBe('SIGTERM')
})

it('a worker that exits before its SIGTERM lands is cancelled all the same; a SIGTERM that fails otherwise is thrown', async () => {
  const exited = dedicatedJob()
  termFails('ESRCH')
  await expect(cancelJob(exited.ws, exited.id, 0)).resolves.toMatchObject({ id: exited.id })
  vi.restoreAllMocks()
  const refused = dedicatedJob()
  termFails('EPERM')
  await expect(cancelJob(refused.ws, refused.id, 0)).rejects.toThrow('kill EPERM')
})
