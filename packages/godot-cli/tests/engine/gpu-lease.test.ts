import { join } from 'node:path'

import { withGpu, Job, withSlots } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { scratch, useFixtures, defined } from '../support/fixtures.ts'

const setup = useFixtures()
afterEach(() => {
  vi.restoreAllMocks()
})

/** Resolves once `ready` holds, polling, or fails after five seconds, which a busy machine may need. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

it('a GPU run waits while another repository’s job draws on the card, says which, then goes', async () => {
  const timing = setup()
  const other = setup()
  const job = new Job(other.ws, 'scenario run', {})
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  let release = () => {}
  let holderEnv: Readonly<Record<string, string | undefined>> = {}
  const holding = withGpu(
    other.ws,
    'gpu',
    { env: { GODOT_DEV_JOB_DIR: job.directory }, timed: true },
    (env) => {
      holderEnv = env
      return new Promise<void>((resolve) => {
        release = resolve
      })
    },
  )
  await until(() => Object.keys(holderEnv).length > 0)

  let timed = false
  const waiting = withGpu(timing.ws, 'gpu', { operation: 'frame timing' }, () => {
    timed = true
    return Promise.resolve()
  })
  await until(() => said.mock.calls.length > 0)
  expect(String(defined(said.mock.calls[0])[0])).toMatch(
    new RegExp(
      `^frame timing: waiting .* for the GPU, which scenario run \\(job ${job.record.id}, pid \\d+`,
      'u',
    ),
  )
  // A copy drawn in software or headless leaves the card alone, and a launch inside the holder's
  // processes shares its lease.
  await withGpu(timing.ws, 'software', {}, () => Promise.resolve())
  await withGpu(other.ws, 'gpu', { env: holderEnv }, () => Promise.resolve())
  expect(timed).toBe(false)

  release()
  await holding
  await waiting
  expect(timed).toBe(true)
  job.finish('passed', null)
})

it('each test takes the GPU lease in a pool of its own, so a holder in another test’s never makes it wait', async () => {
  const timing = setup()
  const other = setup()
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // The suite-wide pool every test file once shared, as a test in another file would hold it.
  const elsewhere = { directory: join(scratch, 'slots/gpu'), size: 1 }
  const pool = {
    ...elsewhere,
    variable: 'GODOT_DEV_GPU_HELD',
    wanted: () => 'the GPU',
    source: 'the one graphics card',
    amount: String,
    kind: 'gpu' as const,
  }
  let release = () => {}
  let held = false
  const holding = withSlots(other.ws, 1, { operation: 'render run', pool }, () => {
    held = true
    return new Promise<void>((resolve) => {
      release = resolve
    })
  })
  await until(() => held)
  const went = await Promise.race([
    withGpu(timing.ws, 'gpu', { operation: 'frame timing' }, () => Promise.resolve(true)),
    Bun.sleep(2000).then(() => false),
  ])
  release()
  await holding
  expect(went).toBe(true)
  expect(said).not.toHaveBeenCalled()
})
