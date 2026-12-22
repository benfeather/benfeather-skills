// What a finished run reports: its peak, its use of the GPU, and its output's truncation.
import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { blenderRun, runLog, runRequest } from '../src/execute.ts'
import { recentPeakGB } from '../src/peaks.ts'
import { runReport } from '../src/runs.ts'
import { fakeBlender, session } from './fake.ts'

describe("a run's report", () => {
  it('a clean run past a memory measure teaches the next run of its kind its peak', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = runRequest({ kind: 'run', script: 'steady.py', args: [], gpu: false }, s.cwd)
    expect(recentPeakGB(ws, request)).toBeUndefined()
    const report = await blenderRun(s, ws, request, runLog(ws, 'run'))
    // A shell's few MB read as 0 GB at the report's precision, but measured, not null
    expect(report.peakMemoryGB).not.toBeNull()
    expect(recentPeakGB(ws, request)).toBeGreaterThanOrEqual(0)
  })

  const request = runRequest(
    { kind: 'run', script: 'r.py', args: [], gpu: false },
    session(fakeBlender()).cwd,
  )
  const result = { command: [], exitCode: 0, timedOut: false, output: 'done', log: null }

  it('reads no peak and no GPU use from a run nothing measured', () => {
    expect(runReport(request, result, 1, '/log')).toMatchObject({
      peakMemoryGB: null,
      gpu: { lease: false, used: false },
      slotWaitMs: 0,
      log: '/log',
    })
  })

  it('notes a run that opened the GPU without the lease, after the note it came with', () => {
    const usage = { peakMemoryBytes: 1, peakProcessBytes: 1, processPeaks: [], gpuSeen: true }
    const report = runReport(request, { ...result, usage, note: 'Capped.' }, 1, '/log')
    expect(report.gpu).toEqual({ lease: false, used: true })
    expect(report.note).toMatch(/^Capped\. .*--gpu/u)
  })

  it('says when its output is the tail of a longer one, and only then', () => {
    expect(runReport(request, { ...result, truncated: true }, 1, '/log').truncated).toBe(true)
    expect(runReport(request, result, 1, '/log')).not.toHaveProperty('truncated')
  })
})
