import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  atomicJson,
  inspectJob,
  ownEnv,
  readJson,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { startJob } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { type JobRecord } from '../../src/jobs/record.ts'
import { adoptJobs, pruneJobs } from '../../src/jobs/retention.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return f
}

it('retention keeps the newest jobs of each operation, running ones and pinned ones', () => {
  const f = setup()
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', jobs: { keep: 2 } }))
  const finished = (operation: string) => {
    const job = startJob(f.ws, operation, {})
    job.finish('passed', null)
    return job.record.id
  }
  const pinned = finished('scenario run')
  atomicJson(join(f.ws.state, 'evidence/fixture/manifest.json'), { jobs: [{ id: pinned }] })
  const runningJob = startJob(f.ws, 'scenario run', {})
  const old = finished('scenario run')
  const other = finished('verify')
  const newer = finished('scenario run')
  const newest = finished('scenario run')
  const left = readdirSync(join(f.ws.state, 'jobs'))
  for (const kept of [pinned, runningJob.record.id, other, newer, newest])
    expect(left).toContain(kept)
  expect(left).not.toContain(old)
  runningJob.finish('passed', null)

  ownEnv()['GODOT_CLI_KEEP_JOBS'] = '1'
  try {
    expect(pruneJobs(f.ws, 'scenario run')).toEqual([])
  } finally {
    delete ownEnv()['GODOT_CLI_KEEP_JOBS']
  }
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', jobs: { keep: 1, prune: false } }),
  )
  expect(pruneJobs(f.ws, 'scenario run')).toEqual([])
})

it("adopted jobs don't count towards keep, and go once jobs.adoptedDays old", () => {
  const f = setup()
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', jobs: { keep: 1 } }))
  const adopted = (finishedAt: string) => {
    const job = startJob(f.ws, 'verify', {})
    job.finish('failed', null)
    job.record.adoptedFrom = '/gone/worktree'
    job.record.finishedAt = finishedAt
    job.save()
    return job.record.id
  }
  const recent = adopted(new Date().toISOString())
  const old = adopted(new Date(Date.now() - 15 * 86_400_000).toISOString())
  const own = startJob(f.ws, 'verify', {})
  own.finish('passed', null)
  const left = readdirSync(join(f.ws.state, 'jobs'))
  expect(left).toContain(recent)
  expect(left).toContain(own.record.id)
  expect(left).not.toContain(old)
})

it('a removed checkout’s jobs are adopted by id, their paths moved and a running one interrupted', () => {
  const from = setup()
  const into = setup()
  const running = startJob(from.ws, 'verify', {})
  const log = running.log('step')
  from.write(log.slice(from.ws.root.length + 1), 'ran\n')
  const shot = join(from.ws.root, '.tmp/shot.png')
  running.artifact(shot)
  const finished = startJob(from.ws, 'test', {})
  finished.finish('passed', null)
  running.finish('passed', null)
  // A job left running when its checkout goes, as its record says.
  atomicJson(join(running.directory, 'job.json'), {
    ...running.record,
    state: 'running',
    artifactHashes: { [log]: 'a', [shot]: 'b' },
  })
  const known = join(into.ws.state, 'jobs', finished.record.id)
  mkdirSync(known, { recursive: true })
  mkdirSync(join(from.ws.state, 'jobs/unreadable'), { recursive: true })
  writeFileSync(join(from.ws.state, 'jobs/unreadable/job.json'), '{')

  const adopted = adoptJobs(from.ws, into.ws)
  expect(adopted.toSorted()).toEqual([running.record.id, 'unreadable'].toSorted())
  expect(readdirSync(known)).toEqual([])
  const copy = join(into.ws.state, 'jobs', running.record.id)
  const record = readJson<JobRecord>(join(copy, 'job.json'))
  expect(record).toMatchObject({ state: 'interrupted', adoptedFrom: from.ws.root })
  expect(record.artifacts).toEqual([join(copy, 'logs/step.log'), shot])
  expect(record.artifactHashes).toEqual({ [join(copy, 'logs/step.log')]: 'a', [shot]: 'b' })
  expect(inspectJob(into.ws, running.record.id).finishedAt).not.toBeNull()
  expect(adoptJobs(setup().ws, into.ws)).toEqual([])
})

/**
 * A finished job of `operation`, `days` old, holding `bytes` of log.
 * @param ws - The checkout.
 * @param operation - The operation.
 * @param days - The days.
 * @param options - Its options.
 * @param options.bytes - The bytes.
 * @param options.adoptedFrom - The adopted from.
 * @returns A finished job of `operation`, `days` old, holding `bytes` of log.
 */
function aged(
  ws: Workspace,
  operation: string,
  days: number,
  { bytes = 0, adoptedFrom = '' } = {},
): string {
  const job = startJob(ws, operation, {})
  job.finish('passed', null)
  job.record.startedAt = new Date(Date.now() - days * 86_400_000).toISOString()
  job.record.finishedAt = job.record.startedAt
  if (adoptedFrom) job.record.adoptedFrom = adoptedFrom
  job.save()
  writeFileSync(join(job.directory, 'host.log'), 'x'.repeat(bytes))
  return job.record.id
}

it('the store past jobs.maxGB loses its oldest finished jobs, never running, pinned or the newest own of an operation', async () => {
  const f = setup()
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', jobs: { maxGB: 450_000 / 2 ** 30 } }),
  )
  const from = { bytes: 100_000, adoptedFrom: '/gone/worktree' }
  const oldest = aged(f.ws, 'verify', 9, from)
  const pinned = aged(f.ws, 'verify', 8, from)
  atomicJson(join(f.ws.state, 'evidence/fixture/manifest.json'), { jobs: [{ id: pinned }] })
  const older = aged(f.ws, 'verify', 7, from)
  const lastOwn = aged(f.ws, 'merge', 6, { bytes: 100_000 })
  const newer = aged(f.ws, 'verify', 1, from)
  const running = startJob(f.ws, 'scenario run', {})
  writeFileSync(join(running.directory, 'host.log'), 'x'.repeat(100_000))

  const dry = await execute('job prune', { dryRun: true }, f.ws.root)
  expect(dry.error).toBeNull()
  const pruned = z.looseObject({
    dryRun: z.boolean(),
    jobs: z.looseObject({ removed: z.array(z.looseObject({ id: z.string() })) }),
  })
  const planned = pruned.parse(dry.data)
  expect(planned.dryRun).toBe(true)
  expect(planned.jobs.removed.map((j) => j.id)).toEqual([oldest, older])
  expect(readdirSync(join(f.ws.state, 'jobs'))).toContain(oldest)

  const done = await execute('job prune', {}, f.ws.root)
  expect(pruned.parse(done.data).jobs.removed.map((j) => j.id)).toEqual([oldest, older])
  const left = readdirSync(join(f.ws.state, 'jobs'))
  for (const kept of [pinned, lastOwn, newer, running.record.id]) expect(left).toContain(kept)
  for (const gone of [oldest, older]) expect(left).not.toContain(gone)
  running.finish('passed', null)
})

it('evidence copies under .tmp/evidence/ go once jobs.evidenceDays old; job prune --dry-run only lists them', async () => {
  const f = setup()
  const old = new Date(Date.now() - 20 * 86_400_000)
  for (const name of ['old-sheet', 'fresh-sheet']) f.write(`.tmp/evidence/${name}/sheet.png`, 'png')
  for (const path of ['old-sheet/sheet.png', 'old-sheet'])
    utimesSync(join(f.ws.root, '.tmp/evidence', path), old, old)
  const dry = await execute('job prune', { dryRun: true }, f.ws.root)
  const planned = z
    .looseObject({
      evidence: z.looseObject({ removed: z.array(z.looseObject({ path: z.string() })) }),
    })
    .parse(dry.data)
  expect(planned.evidence.removed.map((e) => e.path)).toEqual(['.tmp/evidence/old-sheet'])
  expect(readdirSync(join(f.ws.root, '.tmp/evidence'))).toContain('old-sheet')
  await execute('job prune', {}, f.ws.root)
  expect(readdirSync(join(f.ws.root, '.tmp/evidence'))).toEqual(['fresh-sheet'])
})

/**
 * A record's finish, dropped, as a record from before every job kept one.
 * @param ws - The checkout.
 * @param id - The ID.
 */
function unfinished(ws: Workspace, id: string): void {
  const path = join(ws.state, 'jobs', id, 'job.json')
  const record = readJson<JobRecord>(path)
  atomicJson(path, { ...record, finishedAt: null })
}

it('jobs past jobs.keep go before the size cap is weighed; a record with no finish is dated by its start', async () => {
  const f = setup()
  const oldest = aged(f.ws, 'verify', 3, { bytes: 10 })
  unfinished(f.ws, oldest)
  const newest = aged(f.ws, 'verify', 2, { bytes: 10 })
  // Set after the jobs start, each of which prunes past keep itself.
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', jobs: { keep: 1, maxGB: 1e-9 } }),
  )
  // A folder of evidence without a manifest pins nothing.
  mkdirSync(join(f.ws.state, 'evidence/partial'), { recursive: true })
  const pruned = await execute('job prune', { dryRun: true }, f.ws.root)
  expect(pruned.error).toBeNull()
  const removed = z
    .looseObject({
      jobs: z.looseObject({
        removed: z.array(z.looseObject({ id: z.string(), finishedAt: z.string() })),
      }),
    })
    .parse(pruned.data).jobs.removed
  expect(removed.map((job) => job.id)).toEqual([oldest])
  expect(removed[0]?.finishedAt).toBe(inspectJob(f.ws, oldest).startedAt)
  expect(readdirSync(join(f.ws.state, 'jobs'))).toContain(newest)
})

it('jobs.prune false keeps every job and every evidence copy', async () => {
  const f = setup()
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', jobs: { prune: false } }),
  )
  aged(f.ws, 'verify', 400)
  f.write('.tmp/evidence/notes.txt', 'kept')
  const pruned = await execute('job prune', {}, f.ws.root)
  expect(pruned.data).toMatchObject({ jobs: { removed: [] }, evidence: { removed: [] } })
})

it('a loose file in .tmp/evidence/ is weighed by its own age', async () => {
  const f = setup()
  f.write('.tmp/evidence/notes.txt', 'fresh')
  const pruned = await execute('job prune', { dryRun: true }, f.ws.root)
  expect(pruned.data).toMatchObject({ evidence: { removed: [] } })
})

it("an adopted job with no finish ages from its start, and the adopting job's own record is left as written", () => {
  const f = setup()
  f.write(
    'godot-cli.json',
    JSON.stringify({ version: 1, devShell: 'none', jobs: { adoptedDays: 1 } }),
  )
  const old = aged(f.ws, 'verify', 5, { adoptedFrom: '/gone/worktree' })
  unfinished(f.ws, old)
  expect(pruneJobs(f.ws, 'merge')).toEqual([old])
  const from = setup()
  const active = startJob(from.ws, 'merge', {})
  expect(adoptJobs(from.ws, f.ws, active.record.id)).toEqual([active.record.id])
  expect(inspectJob(f.ws, active.record.id).state).toBe('running')
  active.finish('passed', null)
})
