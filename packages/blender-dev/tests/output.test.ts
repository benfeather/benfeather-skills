import { describe, expect, it } from 'vitest'

import { renderResult } from '../src/output.ts'

const run = {
  operation: 'sheet',
  script: '/sheet.py',
  args: [],
  exitCode: 0,
  seconds: 12.5,
  timedOut: false,
  peakMemoryGB: 0.9,
  gpu: { lease: true, used: true },
  slotWaitMs: 0,
  log: '/l.log',
  output: 'PASS\n',
}
const ok = (data: unknown) => ({
  version: 1 as const,
  ok: true,
  operation: 'x',
  jobId: null,
  data,
  error: null,
})

describe('text output', () => {
  it('a run prints its output, then what it took on stderr', () => {
    expect(renderResult(ok(run))).toEqual({
      stdout: 'PASS\n',
      stderr: 'blender-dev sheet: exit 0 in 12.5 s, peak 0.9 GB, held the GPU lease; log /l.log',
    })
  })

  it('a run nothing measured names no peak', () => {
    expect(renderResult(ok({ ...run, peakMemoryGB: null })).stderr).not.toMatch(/peak/u)
  })

  it('an inspect run preserves the animation section from Python', () => {
    const output = `animation 'Rig': active action 'Pose' (frames 1..24)
  NLA track 'Base' (mute=no, solo=no)
    strip 'Loop': action 'Walk', REPLACE, frames 1..24, mute=no
  NLA track 'Correction' (mute=no, solo=yes)
    strip 'Offset': action 'Lean', COMBINE, frames 1..24, mute=no, influence=0.5 (animated)
`
    const rendered = renderResult(ok({ ...run, operation: 'inspect', output }))
    expect(rendered.stdout).toBe(output)
    expect(rendered.stderr).toMatch(/^blender-dev inspect: exit 0 /u)
  })

  it('a failed run prints its output, the line, and the error', () => {
    const failed = {
      ...ok(null),
      ok: false,
      error: {
        code: 'CHECK_FAILED',
        message: 'Blender exited 1.',
        details: { ...run, exitCode: 1 },
        retryable: false,
      },
    }
    expect(renderResult(failed).stderr).toBe(
      'blender-dev sheet: exit 1 in 12.5 s, peak 0.9 GB, held the GPU lease; log /l.log\nerror CHECK_FAILED: Blender exited 1.',
    )
  })

  it("a failed run's note, as a claim capped to the budget gives it, reads between its line and the error (#213)", () => {
    const note = 'Its claim was capped to the whole budget, so it ran alone.'
    const failed = {
      ...ok(null),
      ok: false,
      error: {
        code: 'CHECK_FAILED',
        message: 'Blender exited 1.',
        details: { ...run, exitCode: 1, note },
        retryable: false,
      },
    }
    const lines = renderResult(failed).stderr.split('\n')
    expect(lines.indexOf(note)).toBe(1)
    expect(lines.at(-1)).toMatch(/^error CHECK_FAILED: /u)
  })

  it('a settled job reads as its run, then its state', () => {
    const job = { id: 'J', operation: 'blender-dev sheet', state: 'passed', result: ok(run) }
    expect(renderResult(ok(job)).stderr).toMatch(
      /held the GPU lease; log \/l\.log\njob J \(blender-dev sheet\): passed$/u,
    )
  })

  it('a run that waited for a slot, and drew on the GPU without the lease, says so', () => {
    const waited = { ...run, slotWaitMs: 3000, gpu: { lease: false, used: true } }
    expect(renderResult(ok(waited)).stderr).toMatch(/, waited 3 s for a slot, used the GPU; log /u)
  })

  it('a failure without a run prints its details as JSON', () => {
    const failed = {
      ...ok(null),
      ok: false,
      error: { code: 'LOW_MEMORY', message: 'No room.', details: { free: 1 }, retryable: true },
    }
    const { stderr } = renderResult(failed)
    expect(stderr.split('\n')[0]).toBe('error LOW_MEMORY: No room.')
    expect(JSON.parse(stderr.slice(stderr.indexOf('\n') + 1))).toEqual({ free: 1 })
  })

  it('text data prints as is, other data as JSON', () => {
    expect(renderResult(ok('ready'))).toEqual({ stdout: 'ready', stderr: '' })
    expect(JSON.parse(renderResult(ok({ port: 9876 })).stdout)).toEqual({ port: 9876 })
  })
})
