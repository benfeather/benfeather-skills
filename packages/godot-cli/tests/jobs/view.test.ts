import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, readJson, run } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { cliPath, fixture, defined } from '../support/fixtures.ts'
import { resultShape } from '../support/shapes.ts'

await loadOperations()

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
 * @returns A running job like a verify run.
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
  const data = z
    .looseObject({
      artifacts: z.looseObject({
        count: z.number(),
        shown: z.array(z.string()),
        omitted: z.number(),
      }),
      artifactHashes: z.unknown().optional(),
      children: z.looseObject({
        count: z.number(),
        active: z.number(),
        omitted: z.number(),
        shown: z.array(z.looseObject({ active: z.boolean(), command: z.array(z.string()) })),
      }),
    })
    .parse(result.data)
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
})

it('job inspect links a failed nested CLI job to the log it wrote', async () => {
  const f = fixture({
    'godot-cli.json': JSON.stringify({ devShell: 'none', extensions: ['nested.ts'] }),
    'nested.ts': `import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { define, run, z } from 'godot-cli'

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
  const child = resultShape.parse(parent.data)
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
  expect(
    z
      .looseObject({ logs: z.looseObject({ count: z.number(), shown: z.array(z.unknown()) }) })
      .parse(logs.data).logs,
  ).toMatchObject({
    count: ARTIFACTS,
    omitted: ARTIFACTS - 20,
  })
  const full = await execute('job inspect', { id, full: true }, f.ws.root)
  const record = z
    .looseObject({
      children: z.array(z.looseObject({ command: z.array(z.string()) })),
      artifacts: z.array(z.string()),
    })
    .parse(full.data)
  expect(record.children).toHaveLength(CHILDREN)
  expect(defined(record.children[0]).command).toHaveLength(ARGUMENTS + 2)
  expect(record.artifacts).toHaveLength(ARTIFACTS)
})

it('job list returns one short row a job, without its lists', async () => {
  const { f, id } = busyJob()
  const result = await execute('job list', {}, f.ws.root)
  expect(size(result)).toBeLessThan(1000)
  const rows = z.array(z.record(z.string(), z.unknown())).parse(result.data)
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
})

it('job list names a failed job’s error code', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'verify', {})
  job.finish('failed', { ok: false, error: { code: 'VERIFY_FAILED', message: 'A step failed.' } })
  const result = await execute('job list', {}, f.ws.root)
  expect(result.data).toMatchObject([
    { id: job.record.id, state: 'failed', error: 'VERIFY_FAILED' },
  ])
})

it('job list bounds each job’s input: long lists to a count and their first entries', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const files = Array.from({ length: 400 }, (_, i) => `game/some/folder/script_${i}.gd`)
  const job = new Job(f.ws, 'verify', { files, note: 'x'.repeat(5000), changed: false })
  job.finish('passed', null)
  const result = await execute('job list', {}, f.ws.root)
  expect(size(result)).toBeLessThan(1500)
  const input = defined(
    z.array(z.looseObject({ input: z.record(z.string(), z.unknown()) })).parse(result.data)[0],
  ).input
  expect(input['files']).toEqual({ count: 400, shown: files.slice(0, 8), omitted: 392 })
  expect(input['note']).toBe(`${'x'.repeat(200)}… (4800 more characters)`)
  expect(input['changed']).toBe(false)
  const inspected = await execute('job inspect', { id: job.record.id }, f.ws.root)
  expect(
    z.looseObject({ input: z.looseObject({ files: z.array(z.string()) }) }).parse(inspected.data)
      .input.files,
  ).toHaveLength(400)
})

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
  expect(z.looseObject({ sourceWarning: z.string() }).parse(changed.data).sourceWarning).toContain(
    'Rerun it',
  )
  const kept = await execute('job inspect', { id: steady.record.id }, f.ws.root)
  expect(kept.data).not.toHaveProperty('sourceWarning')
})

it('job inspect --logs --full tails every log the job still has, and shows a child with no command as recorded', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'verify', {})
  atomicJson(join(job.directory, 'children', '4000000.json'), {
    pid: 4_000_000,
    pgid: 4_000_000,
    identity: 'fixture',
    active: false,
  })
  const logs = Array.from({ length: 25 }, (_, i) => job.log(`step_${i}`))
  for (const log of logs) f.write(log.slice(f.ws.root.length + 1), 'line\n')
  // A log the job named but never wrote.
  job.log('never')
  job.finish('passed', null)
  const result = await execute(
    'job inspect',
    { id: job.record.id, logs: true, full: true },
    f.ws.root,
  )
  expect(result.data).toMatchObject({ logs: { count: 25, omitted: 0 } })
  const summary = await execute('job inspect', { id: job.record.id }, f.ws.root)
  expect(summary.data).toMatchObject({ children: { shown: [{ pid: 4_000_000 }] } })
})

it("job wait's brief of a passed job warns when its sources changed while it ran", async () => {
  const f = fixture({ 'game/a.gd': 'extends Node\n' })
  cleanup.push(f.close)
  const job = new Job(f.ws, 'test', {})
  f.write('game/a.gd', 'extends Node3D\n')
  const verdict = { outcome: 'passed', line: '1 of 1 tests passed' }
  job.finish('passed', {
    version: 1,
    ok: true,
    operation: 'test',
    jobId: job.record.id,
    data: { verdict, cases: [{ name: 'a', ok: true }] },
    error: null,
  })
  const result = await execute('job wait', { id: job.record.id }, f.ws.root)
  expect(result.data).toMatchObject({
    tally: '1 of 1 tests passed',
    sourceWarning: expect.stringContaining('Rerun it') as unknown,
  })
})
