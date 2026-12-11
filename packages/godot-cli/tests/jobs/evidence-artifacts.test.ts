// A job's artifacts as evidence pins them: each must still be there, sealed when the job ended and
// unchanged since, or the job is left out whole, naming why.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { failedChecks, pinEvidence, pinPassed } from '../../src/jobs/job-evidence.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

/**
 * A checkout and a passed job that kept `names` (files in .tmp/out/) as its artifacts.
 * @param names - The names.
 * @returns A checkout and a passed job that kept `names`.
 */
function passedWith(names: readonly string[]) {
  const f = setup()
  const job = new Job(f.ws, 'scenario run', {})
  const paths = names.map((name) => join(f.ws.root, '.tmp/out', name))
  for (const path of paths) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'shot')
    job.artifact(path)
  }
  job.finish('passed', null)
  return { f, id: job.record.id, paths, record: join(job.directory, 'job.json') }
}

/**
 * The code pinPassed leaves the job out with.
 * @param run - The run.
 * @returns The code pinPassed leaves the job out with.
 */
const leftOut = (run: ReturnType<typeof passedWith>) =>
  pinPassed(run.f.ws, [run.id]).failed.map((failure) => failure.code)

it('a job whose artifact is gone is left out', () => {
  const run = passedWith(['a.png'])
  rmSync(run.paths[0] ?? '')
  expect(leftOut(run)).toEqual(['EVIDENCE_MISSING'])
})

it('a job that sealed no digest of its artifact is left out', () => {
  const run = passedWith(['a.png'])
  // A record from before digests were sealed has none.
  const text = readFileSync(run.record, 'utf8')
  writeFileSync(
    run.record,
    JSON.stringify(
      JSON.parse(text, (key, value: unknown) => (key === 'artifactHashes' ? undefined : value)),
    ),
  )
  expect(leftOut(run)).toEqual(['EVIDENCE_UNSEALED'])
})

it('a job whose later artifact changed is left out whole, its earlier copies removed', () => {
  const run = passedWith(['a.png', 'b.png'])
  writeFileSync(run.paths[1] ?? '', 'redrawn')
  expect(leftOut(run)).toEqual(['EVIDENCE_CHANGED'])
  expect(readdirSync(join(run.f.ws.state, 'evidence'))).toEqual([])
})

it('an artifact that can no longer be read as a file leaves the job out with the error', () => {
  const run = passedWith(['a.png'])
  const [path = ''] = run.paths
  rmSync(path)
  mkdirSync(path)
  expect(leftOut(run)).toEqual(['EVIDENCE_ERROR'])
})

it('a pin of several jobs fails whole when one is left out, keeping none', () => {
  const good = passedWith(['a.png'])
  const bad = new Job(good.f.ws, 'scenario run', {})
  bad.finish('failed', null)
  expect(() => pinEvidence(good.f.ws, [good.id, bad.record.id])).toThrow(
    expect.objectContaining({ code: 'EVIDENCE_FAILED' }),
  )
  expect(readdirSync(join(good.f.ws.state, 'evidence'))).toEqual([])
})

it("a failed job is named by its tally's failures, or as naming none", () => {
  const f = setup()
  const tallied = new Job(f.ws, 'test', {})
  const verdict = { outcome: 'failed', line: '1 of 2 tests passed; FAIL b; ok a' }
  tallied.finish('failed', {
    ok: false,
    data: null,
    error: { code: 'TESTS_FAILED', message: 'b', details: { verdict }, retryable: false },
  })
  expect(failedChecks(tallied.record)).toBe('1 of 2 tests passed; FAIL b')
  const silent = new Job(f.ws, 'test', {})
  silent.finish('failed', null)
  expect(failedChecks(silent.record)).toBe('its result names no failure')
})

it("evidence pin with no ids pins the checkout's latest passed verify", async () => {
  const f = setup()
  const gate = new Job(f.ws, 'verify', {})
  gate.finish('passed', null)
  const result = await execute('evidence pin', {}, f.ws.root)
  expect(result.data).toMatchObject({ pinned: [gate.record.id] })
})
