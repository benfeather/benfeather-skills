// What the job operations return. A record's lists grow with the job: a verify run starts over a
// hundred process groups, each with its whole command line, and keeps a log per step and test. An
// agent polls `job inspect`, so by default each list is cut to a count and its latest entries, small
// enough for an MCP client's result limit; `full` returns the record as stored.

import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import {
  type Workspace,
  jobChildren,
  jobDirectory,
  unsettled,
  type ChildRecord,
  shortCommand,
} from '@benfeather-skills/engine-runtime'

import { type ResultView, verdictLine } from '../verdict/verdict-line.ts'
import { type JobRecord } from './record.ts'

const SHOWN_CHILDREN = 8
const SHOWN_ARTIFACTS = 10
const SHOWN_INPUT_ITEMS = 8
const SHOWN_INPUT_CHARACTERS = 200
const TAILED_LOGS = 20
const TAIL_LINES = 30

/** A list cut to the entries shown, with how many it held. */
export interface Bounded<T> {
  readonly count: number
  readonly shown: readonly T[]
  readonly omitted: number
}

function bounded<T>(count: number, shown: readonly T[]): Bounded<T> {
  return { count, shown, omitted: count - shown.length }
}

function modified(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

/**
 * The job's process groups: how many, how many still run, and the running then newest ones.
 * @param ws - The checkout.
 * @param id - The ID.
 * @returns The job's process groups.
 */
function childSummary(
  ws: Workspace,
  id: string,
): Bounded<ChildRecord> & { readonly active: number } {
  const directory = join(jobDirectory(ws, id), 'children')
  const children = jobChildren(ws, id).map((child) => ({
    child,
    changed: modified(join(directory, `${child.pid}.json`)),
  }))
  const shown = children
    .toSorted((a, b) => Number(b.child.active) - Number(a.child.active) || b.changed - a.changed)
    .slice(0, SHOWN_CHILDREN)
    .map(({ child }) =>
      child.command === undefined
        ? child
        : Object.assign(child, { command: shortCommand([...child.command]) }),
    )
  return {
    count: children.length,
    active: children.filter((c) => c.child.active).length,
    shown,
    omitted: children.length - shown.length,
  }
}

export type JobSummary = Omit<JobRecord, 'artifacts' | 'artifactHashes'> & {
  tally?: string
  sourceWarning?: string
  artifacts: Bounded<string>
  children: Bounded<ChildRecord> & { readonly active: number }
}

/** What a job whose sources changed while it ran may have played, for its summary. */
const sourceWarning =
  'The sources changed while this job ran, and each Godot copy loads the scripts as they are when it starts: it may have played a mix of old and new, and evidence pin refuses it. Rerun it on a settled tree.'

/**
 * A finished job's verdicts on one line: the tally line its result carries (verdictData), whichever
 * operation gave it, a project extension's included.
 * @param job - The job.
 * @returns A finished job's verdicts on one line.
 */
function jobTally(job: Readonly<JobRecord>): string | null {
  const result = job.result as ResultView | null
  if (typeof result !== 'object' || result === null) return null
  return verdictLine(result)
}

/**
 * A job's record with its lists bounded: the tally of its verdicts after its state, the newest
 * artifacts, the running then newest children with their commands cut short, and no artifact
 * digests (evidence pin reads those itself).
 * @param ws - The checkout.
 * @param job - The job.
 * @returns A job's record with its lists bounded.
 */
export function summarizeJob(ws: Workspace, job: Readonly<JobRecord>): JobSummary {
  const {
    artifacts,
    artifactHashes: _digests,
    id,
    operation,
    input,
    workspace,
    state,
    ...rest
  } = job
  const tally = jobTally(job)
  return {
    id,
    operation,
    state,
    ...(tally !== null && tally !== '' ? { tally } : {}),
    ...(job.sourceChanged ? { sourceWarning } : {}),
    input,
    workspace,
    ...rest,
    artifacts: bounded(artifacts.length, artifacts.slice(-SHOWN_ARTIFACTS)),
    children: childSummary(ws, job.id),
  }
}

/**
 * What job wait returns for a job that passed with a tally: its verdict line and timing, since
 * twenty passing runs in full come to hundreds of lines. Null for any other job, which job wait
 * returns summarised whole.
 * @param job - The job.
 * @returns What job wait returns for a job that passed with a tally.
 */
export function passedBrief(
  job: Readonly<Omit<JobSummary, 'children'>>,
): Record<string, unknown> | null {
  if (job.state !== 'passed' || job.tally === undefined || job.tally === '') return null
  return {
    id: job.id,
    operation: job.operation,
    state: job.state,
    tally: job.tally,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    sourceChanged: job.sourceChanged,
    ...(job.sourceWarning === undefined ? {} : { sourceWarning: job.sourceWarning }),
    details: `job wait --details or job inspect ${job.id} shows its runs`,
  }
}

/**
 * The record as stored, with every process group the job started.
 * @param ws - The checkout.
 * @param job - The job.
 * @returns The record as stored, with every process group the job started.
 */
export function fullJob(
  ws: Workspace,
  job: Readonly<JobRecord>,
): JobRecord & { children: ChildRecord[] } {
  return { ...job, children: jobChildren(ws, job.id) }
}

/**
 * A job's input with what can grow cut short: each list past SHOWN_INPUT_ITEMS to a count and its
 * first entries, each string past SHOWN_INPUT_CHARACTERS to its start. `job inspect` shows it
 * whole.
 * @param value - The value.
 * @returns A job's input with what can grow cut short.
 */
function boundedInput(value: unknown): unknown {
  if (Array.isArray(value))
    return value.length > SHOWN_INPUT_ITEMS
      ? bounded(
          value.length,
          value.slice(0, SHOWN_INPUT_ITEMS).map((item) => boundedInput(item)),
        )
      : value.map((item) => boundedInput(item))
  if (typeof value === 'string' && value.length > SHOWN_INPUT_CHARACTERS)
    return `${value.slice(0, SHOWN_INPUT_CHARACTERS)}… (${value.length - SHOWN_INPUT_CHARACTERS} more characters)`
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, boundedInput(item)]))
  return value
}

/**
 * One line of `job list`: enough to find a job and see how it ended, without its lists.
 * @param job - The job.
 * @returns One line of `job list`.
 */
export function jobRow(job: Readonly<JobRecord>): Record<string, unknown> {
  const result = job.result as { ok?: boolean; error?: { code?: string } | null } | null
  return {
    id: job.id,
    operation: job.operation,
    state: job.state,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    input: boundedInput(job.input),
    error: result?.error?.code ?? null,
    ...(unsettled(job) && job.waiting !== undefined ? { waiting: job.waiting } : {}),
  }
}

export interface LogTail {
  path: string
  tail: string
}

function logTail(path: string): LogTail {
  let text = ''
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    /* A log pruned or never written reads as empty. */
  }
  return { path, tail: text.split('\n').slice(-TAIL_LINES).join('\n') }
}

/**
 * The last lines of each of the job's logs: all of them, or the most recently written few.
 * @param job - The job.
 * @param all - Every one.
 * @returns The last lines of each of the job's logs.
 */
export function jobLogs(job: Readonly<JobRecord>, all: boolean): Bounded<LogTail> {
  const logs = job.artifacts.filter((path) => path.endsWith('.log') && modified(path) > 0)
  const newest = logs.toSorted((a, b) => modified(b) - modified(a))
  const kept = new Set(all ? newest : newest.slice(0, TAILED_LOGS))
  // Shown in the order the job opened them, which is the order its steps ran.
  return bounded(
    logs.length,
    logs.filter((path) => kept.has(path)).map((path) => logTail(path)),
  )
}
