import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { git, inspectJob } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { define, execute } from '../../src/core/operations.ts'
import { pinEvidence } from '../../src/jobs/job-evidence.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures, defined } from '../support/fixtures.ts'

// The parts of evidence pin's report these tests read.
const pinReport = z.looseObject({
  pinned: z.array(z.string()),
  failed: z.array(z.looseObject({ id: z.string(), code: z.string() })),
  manifest: z.string().nullable(),
})

await loadOperations()

const setup = useFixtures()

it('successful mutations create durable results and release the lease', async () => {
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
it('interrupted owners are recovered and failed artifacts cannot be pinned', () => {
  const f = setup()
  const job = new Job(f.ws, 'verify', {})
  job.record.pid = 2147483647
  job.record.identity = 'absent'
  job.save()
  expect(inspectJob(f.ws, job.record.id).state).toBe('interrupted')
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('interrupted')
})
it('pinning requires sealed artifacts and preserves their bytes after later overwrites', () => {
  const f = setup(),
    job = new Job(f.ws, 'verify', {})
  const artifact = join(f.ws.root, '.tmp/result.log')
  job.artifact(artifact)
  f.write('.tmp/result.log', 'passed')
  job.finish('passed', {})
  const pinned = pinEvidence(f.ws, [job.record.id])
  const manifest = z
    .looseObject({ artifacts: z.array(z.looseObject({ preserved: z.string() })) })
    .parse(JSON.parse(readFileSync(pinned, 'utf8')))
  f.write('.tmp/result.log', 'overwritten')
  expect(readFileSync(defined(manifest.artifacts[0]).preserved, 'utf8')).toBe('passed')
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('changed after')
})
it('evidence pin keeps every passed job and names the ones it left out', async () => {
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
  expect(defined(result.error).code).toBe('EVIDENCE_PARTIAL')
  for (const id of [failed.record.id, changed, 'no-such-job'])
    expect(defined(result.error).message).toContain(id)
  const report = pinReport.parse(defined(result.error).details)
  expect(report.pinned).toEqual([first, last])
  expect(report.failed.map((item) => [item.id, item.code])).toEqual([
    [failed.record.id, 'EVIDENCE_FAILED'],
    [changed, 'EVIDENCE_CHANGED'],
    ['no-such-job', defined(report.failed[2]).code],
  ])
  const manifest = z
    .looseObject({
      jobs: z.array(z.looseObject({ id: z.string() })),
      artifacts: z.array(z.looseObject({ preserved: z.string() })),
    })
    .parse(JSON.parse(readFileSync(defined(report.manifest), 'utf8')))
  expect(manifest.jobs.map((job) => job.id)).toEqual([first, last])
  // The changed job's copy is gone; only the two passed jobs' artifacts stay.
  expect(manifest.artifacts.map((a) => readFileSync(a.preserved, 'utf8'))).toEqual([
    'first',
    'last',
  ])
  expect(readdirSync(dirname(defined(report.manifest))).toSorted()).toEqual(
    [...manifest.artifacts.map((a) => basename(a.preserved)), 'manifest.json'].toSorted(),
  )
  const none = await execute('evidence pin', { ids: [failed.record.id] }, f.ws.root)
  expect(defined(none.error).code).toBe('EVIDENCE_FAILED')
  expect(pinReport.parse(defined(none.error).details).manifest).toBeNull()
  const all = await execute('evidence pin', { ids: [first, last] }, f.ws.root)
  expect(all.ok).toBe(true)
  expect(pinReport.parse(all.data).pinned).toEqual([first, last])
})
it('job failures keep diagnostics and release ownership', async () => {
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
  expect(inspectJob(f.ws, defined(result.jobId)).state).toBe('failed')
  expect(existsSync(join(f.ws.state, 'locks/workspace'))).toBe(false)
})
