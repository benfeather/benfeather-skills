import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { afterEach, expect, it } from 'vitest'

import {
  inspectJob,
  Job,
  jobDirectory,
  listJobs,
  settledJob,
  type Workspace,
} from '../src/index.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

function scratch() {
  const { ws, close } = checkout()
  closing.push(close)
  return ws
}

/**
 * A worktree of `main`'s checkout, inside it.
 * @param main - The main checkout.
 * @returns The worktree.
 */
function worktreeOf(main: Workspace): Workspace {
  const root = join(main.root, 'worktree')
  return { ...main, root, isWorktree: true, state: join(root, '.tmp/engine-runtime') }
}

it('a worktree finds a job only the main checkout keeps there, and its own first; an unknown one is its own', () => {
  const main = scratch()
  const worktree = worktreeOf(main)
  const adopted = new Job(main, 'render', {})
  adopted.finish('passed', null)
  expect(jobDirectory(worktree, adopted.record.id)).toBe(adopted.directory)
  const own = new Job(worktree, 'render', {})
  own.finish('passed', null)
  expect(jobDirectory(worktree, own.record.id)).toBe(own.directory)
  expect(jobDirectory(worktree, 'unknown')).toBe(join(worktree.state, 'jobs', 'unknown'))
})

it('a job ID with a path in it is refused, and an unknown one is not found', () => {
  const ws = scratch()
  expect(() => inspectJob(ws, '../escape')).toThrow(
    expect.objectContaining({ code: 'INVALID_JOB_ID' }),
  )
  expect(() => inspectJob(ws, 'unknown')).toThrow(
    expect.objectContaining({ code: 'JOB_NOT_FOUND' }),
  )
})

it('a wait for a job past its deadline returns it unsettled, and stops when its caller stops', async () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  try {
    expect(await settledJob(ws, job.record.id, 50)).toMatchObject({ state: 'running' })
    const stopped = AbortSignal.abort(new Error('caller stopped'))
    await expect(settledJob(ws, job.record.id, waitLimitMs, stopped)).rejects.toThrow(
      'caller stopped',
    )
  } finally {
    job.finish('passed', null)
  }
})

it('a wait for a job gives it once it settles', async () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  const waiting = settledJob(ws, job.record.id, waitLimitMs)
  job.finish('passed', null)
  expect(await waiting).toMatchObject({ state: 'passed' })
})

it('the job list skips folders with no record and records it cannot read', () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  job.finish('passed', null)
  mkdirSync(join(ws.state, 'jobs', 'empty'))
  mkdirSync(join(ws.state, 'jobs', 'torn'))
  writeFileSync(join(ws.state, 'jobs', 'torn', 'job.json'), '{')
  expect(listJobs(ws).map((j) => j.id)).toEqual([job.record.id])
})
