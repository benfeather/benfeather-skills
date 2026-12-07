// How a result reads on a terminal: a run's own output, then a line of what it took; a failure's
// code and message; anything else as indented JSON.

import type { Result } from '@benfeather-skills/engine-runtime'

import type { RunReport } from './runs.ts'

/**
 * Whether `data` is a Blender run's report.
 * @param data - A result's data.
 * @returns Whether it is a run's report.
 */
const isRun = (data: unknown): data is RunReport =>
  typeof data === 'object' && data !== null && 'script' in data && 'output' in data

/**
 * The line after a run: its time, peak memory, wait and GPU, and its log.
 * @param run - The run's report.
 * @returns The line.
 */
function runLine(run: Readonly<RunReport>): string {
  const peak = run.peakMemoryGB === null ? '' : `, peak ${run.peakMemoryGB} GB`
  const wait =
    run.slotWaitMs > 0 ? `, waited ${Math.round(run.slotWaitMs / 1000)} s for a slot` : ''
  const gpu = run.gpu.lease ? ', held the GPU lease' : run.gpu.used ? ', used the GPU' : ''
  return `blender-cli ${run.operation}: exit ${run.exitCode} in ${run.seconds} s${peak}${wait}${gpu}; log ${run.log}`
}

/**
 * A run's line, then its note (a claim capped to the budget, the GPU used without the lease).
 * @param run - The run's report.
 * @returns Its line, then its note when it has one.
 */
const runLines = (run: Readonly<RunReport>): string[] => [
  runLine(run),
  ...(run.note === undefined ? [] : [run.note]),
]

/** A settled job's row with its run's result, as `job wait` and `job status ID` give it. */
interface SettledJob {
  readonly id: string
  readonly operation: string
  readonly state: string
  readonly result: Result
}

/**
 * Whether `data` is a job with a result.
 * @param data - A result's data.
 * @returns Whether it is a settled job.
 */
const isSettledJob = (data: unknown): data is SettledJob =>
  typeof data === 'object' &&
  data !== null &&
  'state' in data &&
  'result' in data &&
  typeof data.result === 'object' &&
  data.result !== null

/** A result as text: what goes to stdout, and what goes to stderr. */
interface Rendered {
  stdout: string
  stderr: string
}

/**
 * A failure: its run's output and line when it has one, its code and message, else its details.
 * @param error - The result's error.
 * @returns The text for stdout and stderr.
 */
function renderError(error: NonNullable<Result['error']>): Rendered {
  const details = error.details
  const run = isRun(details) ? details : undefined
  return {
    stdout: run?.output ?? '',
    stderr: [
      ...(run ? runLines(run) : []),
      `error ${error.code}: ${error.message}`,
      ...(run || details === null ? [] : [JSON.stringify(details, null, 2)]),
    ].join('\n'),
  }
}

/**
 * A success's data: a run's output and line, a string as is, anything else as JSON.
 * @param data - The result's data.
 * @returns The text for stdout and stderr.
 */
function renderData(data: unknown): Rendered {
  if (isRun(data))
    return {
      stdout: data.output,
      stderr: runLines(data).join('\n'),
    }
  if (typeof data === 'string') return { stdout: data, stderr: '' }
  return { stdout: JSON.stringify(data, null, 2), stderr: '' }
}

/**
 * The result as text: stdout's part and stderr's. A settled job reads as its run, then its state.
 * @param result - The command's result.
 * @returns The text for stdout and stderr.
 */
export function renderResult(result: Readonly<Result>): { stdout: string; stderr: string } {
  if (isSettledJob(result.data)) {
    const job = result.data
    const inner = renderResult(job.result)
    return {
      stdout: inner.stdout,
      stderr: `${inner.stderr}\njob ${job.id} (${job.operation}): ${job.state}`,
    }
  }
  return result.error ? renderError(result.error) : renderData(result.data)
}
