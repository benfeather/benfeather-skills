// A job whose owner finishes it and exits between a reader's read of its record and the reader's
// look at the owner: the reader must keep the settled record, not mark it interrupted over it.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { inspectJob, Job, type JobRecord } from '../src/index.ts'
import { checkout } from './fixtures.ts'

/** Run as the reader looks at the owner: the owner's last moves before it is seen gone. */
const owner = vi.hoisted((): { lastMoves?: (() => void) | undefined } => ({}))
vi.mock('../src/owner-gone.ts', () => ({
  ownerGone: () => {
    owner.lastMoves?.()
    return true
  },
}))

const closing: (() => void)[] = []
afterEach(() => {
  owner.lastMoves = undefined
  for (const close of closing.splice(0)) close()
})

it('a job its owner settles just before the reader sees the owner gone keeps its state and result', () => {
  const { ws, close } = checkout()
  closing.push(close)
  const job = new Job(ws, 'render', {})
  const path = join(job.directory, 'job.json')
  const running = readFileSync(path, 'utf8')
  job.finish('failed', { ok: false, error: { code: 'BLENDER_FAILED' } })
  const settled = readFileSync(path, 'utf8')
  writeFileSync(path, running)
  owner.lastMoves = () => {
    writeFileSync(path, settled)
  }
  expect(inspectJob(ws, job.record.id)).toMatchObject({
    state: 'failed',
    result: { error: { code: 'BLENDER_FAILED' } },
  })
  expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
    state: 'failed',
  } satisfies Partial<JobRecord>)
})

it('a job still unsettled once its owner is seen gone reads interrupted', () => {
  const { ws, close } = checkout()
  closing.push(close)
  const job = new Job(ws, 'render', {})
  expect(inspectJob(ws, job.record.id).state).toBe('interrupted')
  job.finish('passed', null)
})
