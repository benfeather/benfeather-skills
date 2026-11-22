// A failed job cited as evidence: pinned only when the caller accepts it, and named by its failures.
import '../../src/registry.ts'
import { Job } from 'dev-runtime'
import { expect, it } from 'vitest'

import { failedChecks, pinEvidence } from '../../src/jobs/job-evidence.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/** A job of an operation with no tally, failed with `message`. */
function failedJob(ws: ReturnType<typeof setup>['ws'], message: string): Job {
  const job = new Job(ws, 'fixture untallied', {})
  job.finish('failed', {
    version: 1,
    ok: false,
    operation: 'fixture untallied',
    jobId: job.record.id,
    data: null,
    error: { code: 'FIXTURE_FAILED', message, details: null, retryable: false },
  })
  return job
}

it('a failed job is pinned only when the caller accepts its failures', () => {
  const f = setup()
  const job = failedJob(f.ws, 'the door stuck')
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('failed')
  expect(pinEvidence(f.ws, [job.record.id], { acceptFailed: true })).toEndWith('manifest.json')
})

it("a failed job without a tally is named by its error's code and first line", () => {
  const f = setup()
  const checks = failedChecks(failedJob(f.ws, 'the door stuck\nat frame 12').record)
  expect(checks).toContain('FIXTURE_FAILED')
  expect(checks).toContain('the door stuck')
  expect(checks).not.toContain('frame 12')
})
