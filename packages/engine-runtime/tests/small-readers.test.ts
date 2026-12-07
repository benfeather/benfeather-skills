import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { Job, parseSlotWait, slotWaitVariable } from '../src/index.ts'
import { cancelRequest, readCancelRequest } from '../src/job-cancellation.ts'
import { keepHeld } from '../src/keep-held.ts'
import { slotWaitMs } from '../src/slot-wait-limit.ts'
import { stopSignal, waitLog } from '../src/slots.ts'
import { staleHeartbeat } from '../src/stale-heartbeat.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const close of closing.splice(0)) close()
})

function scratch() {
  const { ws, close } = checkout()
  closing.push(close)
  return ws
}

it('a cancel request of an unknown shape, or torn, still asks the job to stop', () => {
  const ws = scratch()
  writeFileSync(cancelRequest(ws.root), '"stop"')
  expect(readCancelRequest(ws.root)).toEqual({})
  writeFileSync(cancelRequest(ws.root), '{')
  expect(readCancelRequest(ws.root)).toEqual({})
})

it("a heartbeat that can't be looked at is never stale", () => {
  const file = join(scratch().root, 'file')
  writeFileSync(file, '')
  expect(staleHeartbeat(join(file, 'beat'), Number.POSITIVE_INFINITY)).toBe(false)
})

it('a negative slot wait is no setting, and with none a launch outside a job waits 90 s', () => {
  expect(parseSlotWait('-1')).toBeUndefined()
  vi.stubEnv(slotWaitVariable, '')
  expect(slotWaitMs(undefined, {}, undefined)).toBe(90_000)
})

it("a launch in a job stops with the job or its caller, and logs its wait in the job's folder", () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  closing.push(() => {
    job.finish('passed', null)
  })
  const caller = new AbortController()
  const stop = stopSignal({ signal: caller.signal }, job.directory)
  job.cancel()
  expect(stop?.aborted).toBe(true)
  expect(waitLog(undefined, '')).toBeUndefined()
  expect(waitLog(undefined, '/jobs/render')).toBe('/jobs/render/logs/slot-wait.log')
})

it('a started process with no records has no keeper to start', () => {
  expect(() => {
    keepHeld(process.pid, [], 1000)
  }).not.toThrow()
})
