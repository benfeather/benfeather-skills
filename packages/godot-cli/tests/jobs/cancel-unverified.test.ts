// job cancel's answer when it can't observe a job's children (engine-runtime's cancelJob).
import type * as Runtime from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { useFixtures } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

const setup = useFixtures()

vi.mock('@benfeather-skills/engine-runtime', async (load) => {
  const own = await load<typeof Runtime>()
  const cancelJob: typeof own.cancelJob = async (...asked) => ({
    ...(await own.cancelJob(...asked)),
    unverified: { reason: 'unseen', owner: false, children: [4242] },
  })
  return { ...own, cancelJob }
})

it("job cancel names the children it couldn't observe, which may still run", async () => {
  const f = setup()
  const job = new Job(f.ws, 'engine run', {})
  job.finish('passed', null)
  const result = await execute('job cancel', { id: job.record.id, wait: 0 }, f.ws.root)
  expect(result.data).toMatchObject({ unverified: { children: [4242] } })
})
