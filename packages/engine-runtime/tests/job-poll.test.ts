import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { beatStamp, type BeatStamp } from '../src/beat-stamp.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { jobHeartbeat } from '../src/job-heartbeat.ts'
import { jobPoll } from '../src/job-poll.ts'
import { staleOnSight } from '../src/stale-on-sight.ts'

const made: string[] = []
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

it.skipIf(process.platform !== 'linux')(
  "a job's poll stamps its beat with this boot's monotonic time, which a reader past staleMs reads stale",
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'job-poll-'))
    made.push(directory)
    jobPoll(directory, '')
    const now = beatStamp() as BeatStamp
    const later = { ...now, monotonicMs: now.monotonicMs + heartbeatTiming.staleMs + 1 }
    expect(staleOnSight(jobHeartbeat(directory), { now: () => now })).toBe(false)
    expect(staleOnSight(jobHeartbeat(directory), { now: () => later })).toBe(true)
  },
)
