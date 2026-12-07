// A Blender run's claim of the machine's engine memory: the recent peak of runs like it, with
// headroom, at most its cap (#437).
import { gib, ownEnv } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { blenderRun, runLog, runRequest } from '../src/execute.ts'
import { blenderEngine } from '../src/limits.ts'
import { learnedPeak, recentPeakGB, recordPeak } from '../src/peaks.ts'
import { fakeBlender, session } from './fake.ts'

describe("a run's claim (#437)", () => {
  it('claims the recent peak of runs like it with headroom, not its whole cap', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
    try {
      const request = runRequest({ kind: 'run', script: 'memory.py', args: [], gpu: false }, s.cwd)
      recordPeak(ws, request, 2 * gib)
      const report = await blenderRun(s, ws, request, runLog(ws, 'run'))
      expect(report.output).toContain(`"slots": ${String(2.5 * gib)}`)
    } finally {
      delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
    }
  })

  it('judges a kind of run by the most of its latest five peaks', () => {
    const ws = checkout(session(fakeBlender()).cwd)
    const kind = { operation: 'run', script: '/a.py' }
    expect(recentPeakGB(ws, kind)).toBeUndefined()
    for (const gb of [9, 1, 2, 3, 2, 1]) recordPeak(ws, kind, gb * gib)
    expect(recentPeakGB(ws, kind)).toBe(3)
    expect(recentPeakGB(ws, { ...kind, blend: '/b.blend' })).toBeUndefined()
  })

  it('claims at most its limit, and all of it with no recent run', () => {
    const env = { BLENDER_DEV_MEMORY_GB: '4' }
    expect(blenderEngine(env, 6).memory.claimBytes).toBe(4 * gib)
    expect(blenderEngine(env).memory.claimBytes).toBe(4 * gib)
    expect(blenderEngine(env, 1).memory.claimBytes).toBe(1.5 * gib)
  })
  it('learns only from a clean run: a crash or a timeout never sets a claim', () => {
    const usage = { peakProcessBytes: 2 * gib }
    expect(learnedPeak({ exitCode: 0, timedOut: false, usage })).toBe(2 * gib)
    expect(learnedPeak({ exitCode: 3, timedOut: false, usage })).toBeUndefined()
    expect(learnedPeak({ exitCode: 0, timedOut: true, usage })).toBeUndefined()
  })
})
