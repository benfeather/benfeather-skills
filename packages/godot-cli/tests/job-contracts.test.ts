import '../src/operations/index.ts'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { expect, test } from 'vitest'
import { z } from 'zod'

import { git } from '../src/core/context.ts'
import { pinEvidence, type PinReport } from '../src/core/job-evidence.ts'
import { inspectJob } from '../src/core/job-store.ts'
import { Job } from '../src/core/jobs.ts'
import { define, execute } from '../src/core/operations.ts'
import { useFixtures } from './fixtures.ts'

const setup = useFixtures()

test('successful mutations create durable results and release the lease', async () => {
  define({
    name: 'fixture mutation',
    description: 'Mutation fixture.',
    schema: z.object({}).strict(),
    exclusive: true,
    handler: (ctx) => {
      writeFileSync(join(ctx.ws.root, 'example.md'), 'changed\n')
      return { changed: ['example.md'] }
    },
  })
  const f = setup({ 'example.md': 'todo\n' })
  const result = await execute('fixture mutation', {}, f.ws.root)
  expect(result.ok).toBe(true)
  expect(readFileSync(join(f.ws.root, 'example.md'), 'utf8')).toBe('changed\n')
  expect(existsSync(join(f.ws.state, 'locks/workspace'))).toBe(false)
  expect(git(f.ws.root, ['log', '--oneline']).split('\n')).toHaveLength(1)
})
test('interrupted owners are recovered and failed artifacts cannot be pinned', () => {
  const f = setup()
  const job = new Job(f.ws, 'verify', {})
  job.record.pid = 2147483647
  job.record.identity = 'absent'
  job.save()
  expect(inspectJob(f.ws, job.record.id).state).toBe('interrupted')
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('interrupted')
})
test('pinning requires sealed artifacts and preserves their bytes after later overwrites', () => {
  const f = setup(),
    job = new Job(f.ws, 'verify', {})
  const artifact = join(f.ws.root, '.tmp/result.log')
  job.artifact(artifact)
  f.write('.tmp/result.log', 'passed')
  job.finish('passed', {})
  const pinned = pinEvidence(f.ws, [job.record.id])
  const manifest = JSON.parse(readFileSync(pinned, 'utf8')) as {
    artifacts: { preserved: string }[]
  }
  f.write('.tmp/result.log', 'overwritten')
  expect(readFileSync(manifest.artifacts[0]!.preserved, 'utf8')).toBe('passed')
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('changed after')
})
test('evidence pin keeps every passed job and names the ones it left out', async () => {
  const f = setup()
  const passed = (name: string) => {
    const job = new Job(f.ws, 'verify', {})
    job.artifact(join(f.ws.root, `.tmp/${name}.log`))
    f.write(`.tmp/${name}.log`, name)
    job.finish('passed', {})
    return job.record.id
  }
  const first = passed('first')
  const changed = passed('changed')
  const last = passed('last')
  f.write('.tmp/changed.log', 'overwritten')
  const failed = new Job(f.ws, 'verify', {})
  failed.finish('failed', {})
  const ids = [first, failed.record.id, changed, 'no-such-job', last]
  const result = await execute('evidence pin', { ids }, f.ws.root)
  expect(result.ok).toBe(false)
  expect(result.error!.code).toBe('EVIDENCE_PARTIAL')
  for (const id of [failed.record.id, changed, 'no-such-job'])
    expect(result.error!.message).toContain(id)
  const report = result.error!.details as PinReport
  expect(report.pinned).toEqual([first, last])
  expect(report.failed.map((item) => [item.id, item.code])).toEqual([
    [failed.record.id, 'EVIDENCE_FAILED'],
    [changed, 'EVIDENCE_CHANGED'],
    ['no-such-job', report.failed[2]!.code],
  ])
  const manifest = JSON.parse(readFileSync(report.manifest!, 'utf8')) as {
    jobs: { id: string }[]
    artifacts: { preserved: string }[]
  }
  expect(manifest.jobs.map((job) => job.id)).toEqual([first, last])
  // The changed job's copy is gone; only the two passed jobs' artifacts stay.
  expect(manifest.artifacts.map((a) => readFileSync(a.preserved, 'utf8'))).toEqual([
    'first',
    'last',
  ])
  expect(readdirSync(dirname(report.manifest!)).toSorted()).toEqual(
    [...manifest.artifacts.map((a) => basename(a.preserved)), 'manifest.json'].toSorted(),
  )
  const none = await execute('evidence pin', { ids: [failed.record.id] }, f.ws.root)
  expect(none.error!.code).toBe('EVIDENCE_FAILED')
  expect((none.error!.details as PinReport).manifest).toBeNull()
  const all = await execute('evidence pin', { ids: [first, last] }, f.ws.root)
  expect(all.ok).toBe(true)
  expect((all.data as PinReport).pinned).toEqual([first, last])
})
test('job failures keep diagnostics and release ownership', async () => {
  define({
    name: 'fixture failure',
    description: 'Failure fixture.',
    schema: z.object({}).strict(),
    job: true,
    exclusive: true,
    handler: () => {
      throw new Error('Fixture failure')
    },
  })
  const f = setup(),
    result = await execute('fixture failure', {}, f.ws.root)
  expect(result.ok).toBe(false)
  expect(result.jobId).not.toBeNull()
  expect(inspectJob(f.ws, result.jobId!).state).toBe('failed')
  expect(existsSync(join(f.ws.state, 'locks/workspace'))).toBe(false)
})
