import '../src/operations/index.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, Job, readJson, run, type Result } from 'dev-runtime'
import { steppedClock } from 'dev-runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'

import { execute } from '../src/core/operations.ts'
import { cliPath, fixture, defined } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const ARGUMENTS = 300,
  ARTIFACTS = 150,
  CHILDREN = 300

/**
 * A running job like a verify run: hundreds of process groups, each a formatter-style command over
 * hundreds of files, and a log per step. Two groups still run; none is a real process.
 */
function busyJob() {
  const f = fixture()
  const job = new Job(f.ws, 'verify', {})
  cleanup.push(f.close, () => {
    job.finish('passed', null)
  })
  const files = Array.from({ length: ARGUMENTS }, (_, i) => `game/some/folder/script_${i}.gd`)
  for (let i = 0; i < CHILDREN; i++) {
    const pid = 4_000_000 + i
    atomicJson(join(job.directory, 'children', `${pid}.json`), {
      pid,
      pgid: pid,
      identity: 'fixture',
      active: i >= CHILDREN - 2,
      command: ['gdscript-formatter', '--check', ...files],
    })
  }
  for (let i = 0; i < ARTIFACTS; i++) {
    const log = job.log(`tests_case_${i}`)
    f.write(log.slice(f.ws.root.length + 1), `case ${i}\n`.repeat(40))
  }
  return { f, id: job.record.id }
}

const size = (value: unknown) => JSON.stringify(value).length

it('job inspect summarises a busy job’s children and artifacts within a bounded size', async () => {
  const { f, id } = busyJob()
  const result = await execute('job inspect', { id }, f.ws.root)
  expect(result.ok).toBe(true)
  expect(size(result)).toBeLessThan(8000)
  const data = result.data as {
    artifacts: { count: number; shown: string[]; omitted: number }
    artifactHashes?: unknown
    children: {
      count: number
      active: number
      omitted: number
      shown: { active: boolean; command: string[] }[]
    }
  }
  expect(data.children).toMatchObject({ count: CHILDREN, active: 2, omitted: CHILDREN - 8 })
  // Running groups come first, and each command keeps its program and its last arguments.
  expect(data.children.shown.slice(0, 2).every((child) => child.active)).toBe(true)
  const command = defined(data.children.shown[0]).command
  expect(command).toHaveLength(9)
  expect(command.slice(0, 2)).toEqual(['gdscript-formatter', '--check'])
  expect(command[4]).toBe(`… ${ARGUMENTS + 2 - 8} more arguments`)
  expect(command.at(-1)).toBe(`game/some/folder/script_${ARGUMENTS - 1}.gd`)
  expect(data.artifacts).toMatchObject({ count: ARTIFACTS, omitted: ARTIFACTS - 10 })
  expect(data.artifacts.shown.at(-1)).toEndWith(`tests_case_${ARTIFACTS - 1}.log`)
  expect(data.artifactHashes).toBeUndefined()
}, 30_000)

it('job inspect links a failed nested CLI job to the log it wrote', async () => {
  const f = fixture({
    'godot-dev.json': JSON.stringify({ devShell: 'none', extensions: ['nested.ts'] }),
    'nested.ts': `import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { define, run, z } from 'godot-dev'

define({
  name: 'fixture parent',
  description: 'Run a job that writes a log and fails',
  schema: z.object({}).strict(),
  job: true,
  handler: async ({ env, ws }) => {
    const child = await run([process.execPath, ${JSON.stringify(cliPath)}, 'fixture', 'child', '--json'], {
      cwd: ws.root,
      env,
    })
    return JSON.parse(child.output)
  },
})

define({
  name: 'fixture child',
  description: 'Write a log and fail',
  schema: z.object({}).strict(),
  job: true,
  handler: ({ job }) => {
    const log = job.log('nested')
    mkdirSync(dirname(log), { recursive: true })
    writeFileSync(log, 'output from the nested job')
    throw new Error('fixture failure')
  },
})
`,
  })
  cleanup.push(f.close)

  const parent = await execute('fixture parent', {}, f.ws.root)
  expect(parent.ok).toBe(true)
  const child = parent.data as Result
  expect(child.ok).toBe(false)
  const childId = defined(child.jobId)
  const parentId = defined(parent.jobId)
  const log = join(f.ws.state, 'jobs', childId, 'logs', 'nested.log')
  expect(readFileSync(log, 'utf8')).toBe('output from the nested job')

  const children = join(f.ws.state, 'jobs', parentId, 'children')
  const record = defined(readdirSync(children).find((name) => name.endsWith('.json')))
  expect(readJson(join(children, record))).toMatchObject({ jobId: childId, logPaths: [log] })

  const inspected = await run([process.execPath, cliPath, 'job', 'inspect', parentId, '--json'], {
    cwd: f.ws.root,
  })
  expect(inspected.exitCode).toBe(0)
  expect(JSON.parse(inspected.output)).toMatchObject({
    ok: true,
    data: { children: { shown: [{ active: false, jobId: childId, logPaths: [log] }] } },
  })
})

it('job inspect --logs tails the newest logs only, and --full returns the whole record', async () => {
  const { f, id } = busyJob()
  const logs = await execute('job inspect', { id, logs: true }, f.ws.root)
  expect(size(logs)).toBeLessThan(25_000)
  expect((logs.data as { logs: { count: number; shown: unknown[] } }).logs).toMatchObject({
    count: ARTIFACTS,
    omitted: ARTIFACTS - 20,
  })
  const full = await execute('job inspect', { id, full: true }, f.ws.root)
  const record = full.data as { children: { command: string[] }[]; artifacts: string[] }
  expect(record.children).toHaveLength(CHILDREN)
  expect(defined(record.children[0]).command).toHaveLength(ARGUMENTS + 2)
  expect(record.artifacts).toHaveLength(ARTIFACTS)
}, 30_000)

it('job list returns one short row a job, without its lists', async () => {
  const { f, id } = busyJob()
  const result = await execute('job list', {}, f.ws.root)
  expect(size(result)).toBeLessThan(1000)
  const rows = result.data as Record<string, unknown>[]
  expect(rows).toHaveLength(1)
  expect(Object.keys(defined(rows[0]))).toEqual([
    'id',
    'operation',
    'state',
    'startedAt',
    'finishedAt',
    'input',
    'error',
  ])
  expect(rows[0]).toMatchObject({ id, operation: 'verify', state: 'running', error: null })
}, 30_000)

it('job list bounds each job’s input: long lists to a count and their first entries', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const files = Array.from({ length: 400 }, (_, i) => `game/some/folder/script_${i}.gd`)
  const job = new Job(f.ws, 'verify', { files, note: 'x'.repeat(5000), changed: false })
  job.finish('passed', null)
  const result = await execute('job list', {}, f.ws.root)
  expect(size(result)).toBeLessThan(1500)
  const input = defined((result.data as { input: Record<string, unknown> }[])[0]).input
  expect(input['files']).toEqual({ count: 400, shown: files.slice(0, 8), omitted: 392 })
  expect(input['note']).toBe(`${'x'.repeat(200)}… (4800 more characters)`)
  expect(input['changed']).toBe(false)
  const inspected = await execute('job inspect', { id: job.record.id }, f.ws.root)
  expect((inspected.data as { input: { files: string[] } }).input.files).toHaveLength(400)
})

it('job wait returns a job once it finishes, summarised with its tally', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'verify', {})
  setTimeout(() => {
    job.finish('failed', {
      version: 1,
      ok: false,
      operation: 'verify',
      jobId: job.record.id,
      data: null,
      error: {
        code: 'VERIFY_FAILED',
        message: 'Failed: types',
        details: [{ step: 'types', ok: false, error: 'x' }],
        retryable: false,
      },
    })
  }, 300)
  const started = Date.now()
  const result = await execute('job wait', { id: job.record.id, timeout: 10 }, f.ws.root)
  expect(Date.now() - started).toBeLessThan(5000)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({
    id: job.record.id,
    state: 'failed',
    tally: '0 of 1 steps passed; FAIL types',
    artifacts: { count: 0 },
  })
})

it('job wait without a timeout flag stays with a several-minute scenario until it passes', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'scenario run', { names: ['sightseer_third'], render: 'gpu' })
  cleanup.push(steppedClock())
  setTimeout(() => {
    job.finish('passed', null)
  }, 180_000)

  const waiting = execute('job wait', { id: job.record.id }, f.ws.root)
  await vi.runAllTimersAsync()
  expect(await waiting).toMatchObject({
    ok: true,
    data: { id: job.record.id, state: 'passed' },
  })
})

it('job wait fails at its timeout naming the job and its state, and returns an orphan at once', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'scenario run', {})
  const timeout = 0.03
  const wait = await run(
    [
      process.execPath,
      cliPath,
      'job',
      'wait',
      job.record.id,
      '--timeout',
      String(timeout),
      '--json',
    ],
    { cwd: f.ws.root },
  )
  expect(wait.exitCode).toBe(1)
  const result = JSON.parse(wait.output) as Result
  expect(result.ok).toBe(false)
  const error = defined(result.error)
  expect(error).toMatchObject({ code: 'JOB_WAIT_TIMEOUT', retryable: true })
  const retryCommand = `godot-dev job wait ${job.record.id}`
  expect(error.message).toMatch(/timed out/iu)
  expect(error.message).toContain(`Job ${job.record.id} (scenario run) is still running`)
  expect(error.message).toContain(retryCommand)
  expect(error.details).toMatchObject({
    id: job.record.id,
    state: 'running',
    finishedAt: null,
    timeoutSeconds: timeout,
    retryCommand,
  })
  job.finish('passed', null)
  const retried = await execute('job wait', { id: job.record.id }, f.ws.root)
  expect(retried.ok).toBe(true)
  expect(retried.data).toMatchObject({ id: job.record.id, state: 'passed' })

  // A job whose owner died is interrupted, not waited on.
  const orphan = new Job(f.ws, 'scenario run', {})
  const path = join(orphan.directory, 'job.json')
  atomicJson(path, { ...orphan.record, pid: 2 ** 22 + 12345, identity: 'gone' })
  const settled = await execute('job wait', { id: orphan.record.id, timeout: 10 }, f.ws.root)
  expect(settled.data).toMatchObject({ state: 'interrupted' })
})

/**
 * Waits on `id` with the default timeout on a stepped clock while `end` settles it a minute in, and
 * returns the wait's result and how long it outlived the end.
 */
async function waitThroughEnd(root: string, id: string, end: () => void) {
  cleanup.push(steppedClock())
  let endedAt = Number.POSITIVE_INFINITY
  setTimeout(() => {
    end()
    endedAt = Date.now()
  }, 60_000)
  const waiting = execute('job wait', { id }, root)
  await vi.runAllTimersAsync()
  const result = await waiting
  return { result, lag: Date.now() - endedAt }
}

// A poll, not the minutes left of the default timeout.
const ONE_POLL_MS = 5_000

it.each([
  ['failed', (job: Job) => job.finish('failed', null)],
  ['cancelled', (job: Job) => job.finish('cancelled', null)],
  [
    'interrupted',
    (job: Job) => {
      atomicJson(join(job.directory, 'job.json'), {
        ...job.record,
        pid: 2 ** 22 + 12345,
        identity: 'gone',
      })
    },
  ],
] as const)(
  'job wait returns a job that ends %s within a poll, not at its timeout',
  async (state, end) => {
    const f = fixture()
    cleanup.push(f.close)
    const job = new Job(f.ws, 'scenario run', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const { result, lag } = await waitThroughEnd(f.ws.root, job.record.id, () => {
      end(job)
    })
    expect(result).toMatchObject({ ok: true, data: { id: job.record.id, state } })
    expect(lag).toBeLessThan(ONE_POLL_MS)
  },
)

it('a job whose sources changed while it ran says what that means for its verdict', async () => {
  const f = fixture({ 'game/a.gd': 'extends Node\n' })
  cleanup.push(f.close)
  const steady = new Job(f.ws, 'scenario run', {})
  steady.finish('passed', {})
  const job = new Job(f.ws, 'scenario run', {})
  f.write('game/a.gd', 'extends Node3D\n')
  job.finish('passed', {})
  const changed = await execute('job inspect', { id: job.record.id }, f.ws.root)
  expect(changed.data).toMatchObject({ sourceChanged: true })
  expect((changed.data as { sourceWarning: string }).sourceWarning).toContain('Rerun it')
  const kept = await execute('job inspect', { id: steady.record.id }, f.ws.root)
  expect(kept.data).not.toHaveProperty('sourceWarning')
})
