import { rmSync, statSync } from 'node:fs'

import { afterEach, expect, it } from 'vitest'

import { beatStamp } from '../src/beat-stamp.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { inspectJob } from '../src/index.ts'
import { jobHeartbeat } from '../src/job-heartbeat.ts'
import { jobPoll } from '../src/job-poll.ts'
import { sleptMs } from '../src/slept-ms.ts'
import { staleOnSight } from '../src/stale-on-sight.ts'
import { checkout } from './fixtures.ts'
import { beatAgo, foreignJob } from './foreign-job.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

function scratch() {
  const { ws, close } = checkout()
  closing.push(close)
  return ws
}

it.skipIf(process.platform !== 'linux')(
  'a job whose owner, in another pid namespace, stopped beating longer ago than the machine slept reads interrupted at the first look',
  () => {
    const ws = scratch()
    const { id, directory } = foreignJob(ws)
    beatAgo(directory, Number(sleptMs()) + 10 * 60_000)
    expect(inspectJob(ws, id).state).toBe('interrupted')
  },
)

it('a job whose owner, in another pid namespace, keeps its heartbeat reads running', () => {
  const ws = scratch()
  const { id } = foreignJob(ws)
  expect(inspectJob(ws, id).state).toBe('running')
})

it('a job from another pid namespace with no heartbeat, recorded before them, reads running', () => {
  const ws = scratch()
  const { id, directory } = foreignJob(ws)
  rmSync(jobHeartbeat(directory))
  expect(inspectJob(ws, id).state).toBe('running')
})

it("a job's poll keeps its heartbeat fresh as time passes", () => {
  const ws = scratch()
  const { directory } = foreignJob(ws)
  let now = Date.now()
  const due = jobPoll(directory, undefined, () => now)
  beatAgo(directory, 10 * 60_000)
  now += 60_000
  due()
  expect(statSync(jobHeartbeat(directory)).mtimeMs).toBeGreaterThan(Date.now() - 60_000)
})

it.skipIf(process.platform !== 'linux')(
  "a job's poll stamps its beat with this boot's monotonic time, which a reader past staleMs reads stale",
  () => {
    const { directory } = foreignJob(scratch())
    const later = () => {
      const now = beatStamp()
      return now && { ...now, monotonicMs: now.monotonicMs + heartbeatTiming.staleMs + 1 }
    }
    expect(staleOnSight(jobHeartbeat(directory), { now: beatStamp })).toBe(false)
    expect(staleOnSight(jobHeartbeat(directory), { now: later })).toBe(true)
  },
)
