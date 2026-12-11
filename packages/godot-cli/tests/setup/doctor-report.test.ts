// What doctor reports of a checkout's hooks and of a job running unqueued, and that it changes nothing.
import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { runDoctor } from '../support/doctor-run.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it("doctor names Claude's hooks where the checkout configures them, and a running job without a wait", async () => {
  const f = setup({ 'project.godot': '[application]\n', '.claude/settings.json': '{}\n' })
  const job = new Job(f.ws, 'test', {})
  try {
    const { data } = await runDoctor(f.ws.root)
    expect(data).toMatchObject({
      safeguards: { hookConfiguration: 'Claude hooks configured; attachment depends on host' },
      jobs: [{ id: job.record.id, operation: 'test' }],
    })
    expect(data).not.toMatchObject({ jobs: [{ waiting: expect.anything() as unknown }] })
  } finally {
    job.finish('passed', null)
  }
})

it('read-only doctor creates no job or source changes', async () => {
  const f = setup()
  const result = await runDoctor(f.ws.root)
  expect(result.ok).toBe(true)
  expect(result.jobId).toBeNull()
  expect(git(f.ws.root, ['status', '--porcelain'])).toBe('')
})
