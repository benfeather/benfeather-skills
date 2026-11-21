import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it } from 'vitest'

import {
  memoryHeldVariable,
  memoryPool,
  settledJob,
  takeSlots,
  type JobRecord,
} from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { processRecord } from '../src/process-record.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
beforeEach(() => {
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '26.5'
})
afterEach(() => {
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  delete process.env[memoryHeldVariable]
  for (const close of closing.splice(0)) close()
})

/** A checkout with a job `state` owned by this process, as a detached job's worker owns one. */
function withJob(state: JobRecord['state']) {
  const { ws, close } = checkout()
  closing.push(close)
  const directory = join(ws.state, 'jobs', 'render-1')
  mkdirSync(directory, { recursive: true })
  const record = {
    version: 1,
    id: 'render-1',
    operation: 'render run',
    input: {},
    workspace: ws.root,
    state,
    ...processRecord(process.pid),
    startedAt: new Date().toISOString(),
    finishedAt: state === 'passed' ? new Date().toISOString() : null,
    provenance: null,
    finalProvenance: null,
    sourceChanged: false,
    artifacts: [],
    artifactHashes: {},
    result: null,
  }
  writeFileSync(join(directory, 'job.json'), JSON.stringify(record))
  return ws
}

/** Holds a memory claim and runs inside it, as a capped test command does. */
async function insideClaim(ws: ReturnType<typeof withJob>) {
  const claim = await takeSlots(ws, 6 * gib, { pool: memoryPool(), operation: 'test' })
  closing.push(claim.release)
  Object.assign(process.env, claim.env)
}

it('a wait inside a live memory claim fails RESOURCE_BUSY at once on a job not yet settled', async () => {
  const ws = withJob('queued')
  await insideClaim(ws)
  const started = performance.now()
  await expect(settledJob(ws, 'render-1', 60_000)).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    retryable: true,
  })
  expect(performance.now() - started).toBeLessThan(1000)
})

it('a wait inside a live memory claim returns a settled job at once', async () => {
  const ws = withJob('passed')
  await insideClaim(ws)
  await expect(settledJob(ws, 'render-1', 60_000)).resolves.toMatchObject({ state: 'passed' })
})
