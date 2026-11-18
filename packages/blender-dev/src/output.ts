// How a result reads on a terminal: a run's own output, then a line of what it took; a failure's
// code and message; anything else as indented JSON.

import type { Result } from 'dev-runtime'

import type { RunReport } from './runs.ts'

/** Whether `data` is a Blender run's report. */
const isRun = (data: unknown): data is RunReport =>
  typeof data === 'object' && data !== null && 'script' in data && 'output' in data

/** The line after a run: its time, peak memory, wait and GPU, and its log. */
function runLine(run: Readonly<RunReport>): string {
  const peak = run.peakMemoryGB === null ? '' : `, peak ${run.peakMemoryGB} GB`
  const wait =
    run.slotWaitMs > 0 ? `, waited ${Math.round(run.slotWaitMs / 1000)} s for a slot` : ''
  const gpu = run.gpu.lease ? ', held the GPU lease' : run.gpu.used ? ', used the GPU' : ''
  return `blender-dev ${run.operation}: exit ${run.exitCode} in ${run.seconds} s${peak}${wait}${gpu}; log ${run.log}`
}

/** A settled job's row with its run's result, as `job wait` and `job status ID` give it. */
interface SettledJob {
  readonly id: string
  readonly operation: string
  readonly state: string
  readonly result: Result
}

/** Whether `data` is a job with a result. */
const isSettledJob = (data: unknown): data is SettledJob =>
  typeof data === 'object' &&
  data !== null &&
  'state' in data &&
  'result' in data &&
  typeof data.result === 'object' &&
  data.result !== null

/** The result as text: stdout's part and stderr's. A settled job reads as its run, then its state. */
export function renderResult(result: Readonly<Result>): { stdout: string; stderr: string } {
  if (isSettledJob(result.data)) {
    const job = result.data
    const inner = renderResult(job.result)
    return {
      stdout: inner.stdout,
      stderr: `${inner.stderr}\njob ${job.id} (${job.operation}): ${job.state}`,
    }
  }
  if (result.error) {
    const details = result.error.details
    const run = isRun(details) ? details : undefined
    return {
      stdout: run?.output ?? '',
      stderr: [
        ...(run ? [runLine(run)] : []),
        `error ${result.error.code}: ${result.error.message}`,
        ...(run || details === null ? [] : [JSON.stringify(details, null, 2)]),
      ].join('\n'),
    }
  }
  if (isRun(result.data))
    return {
      stdout: result.data.output,
      stderr: [
        runLine(result.data),
        ...(result.data.note === undefined ? [] : [result.data.note]),
      ].join('\n'),
    }
  if (typeof result.data === 'string') return { stdout: result.data, stderr: '' }
  return { stdout: JSON.stringify(result.data, null, 2), stderr: '' }
}
