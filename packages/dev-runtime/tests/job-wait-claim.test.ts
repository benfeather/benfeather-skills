import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { admit, settledJob, type JobRecord } from '../src/index.ts'
import { processRecord } from '../src/process-record.ts'
import { caller, headless } from './admission-support.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
const saved = { ...process.env }
afterEach(() => {
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]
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

/** Runs `wait` inside an admitted engine's memory claim, as a capped test command's process does. */
function insideClaim<T>(ws: ReturnType<typeof withJob>, wait: () => Promise<T>): Promise<T> {
  const run = {
    operation: 'test',
    engines: [headless()],
    readsImport: false,
    queue: 'wait',
  } as const
  return admit(ws, { ...run, inside: caller() }, (held) => {
    Object.assign(process.env, held.env)
    return wait()
  })
}

it('a wait inside a live memory claim fails RESOURCE_BUSY at once on a job not yet settled', async () => {
  const ws = withJob('queued')
  const started = performance.now()
  await expect(insideClaim(ws, () => settledJob(ws, 'render-1', 60_000))).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    retryable: true,
  })
  expect(performance.now() - started).toBeLessThan(1000)
})

it('a wait inside a live memory claim returns a settled job at once', async () => {
  const ws = withJob('passed')
  await expect(insideClaim(ws, () => settledJob(ws, 'render-1', 60_000))).resolves.toMatchObject({
    state: 'passed',
  })
})
