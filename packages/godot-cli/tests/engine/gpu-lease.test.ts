// The machine's GPU lease as godot-cli admits it: a drawn run waits for another repository's job,
// naming it; software and headless runs, and launches inside the holder's admission, go at once.
import { join } from 'node:path'

import {
  admit,
  type Admission,
  type Render,
  type Workspace,
  ownEnv,
} from '@benfeather-skills/engine-runtime'
import { fakeMachine } from '@benfeather-skills/engine-runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { Job } from '../../src/core/jobs.ts'
import { holdAdmission, rootContext } from '../support/admissions.ts'
import { scratch, useFixtures, defined } from '../support/fixtures.ts'

const setup = useFixtures()
afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * Resolves once `ready` holds, polling, or fails after five seconds, which a busy machine may need.
 * @param ready - Whether it is ready.
 */
async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/**
 * Admits a turn drawing as `render` in `ws` inside `inside`, resolving true once it runs.
 * @param ws - The checkout.
 * @param render - The render.
 * @param inside - The inside.
 * @param operation - The operation.
 * @returns Whether it does.
 */
const draw = (
  ws: Workspace,
  render: Render,
  inside: Admission | ReturnType<typeof engineCaller>,
  operation = 'frame timing',
): Promise<boolean> =>
  admit(
    ws,
    {
      operation,
      render,
      timed: render === 'gpu',
      engines: [],
      inside,
    },
    () => Promise.resolve(true),
  )

it('a GPU run waits while another repository’s job draws on the card, says which, then goes', async () => {
  const timing = setup()
  const other = setup()
  const job = new Job(other.ws, 'scenario run', {})
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const env = { ...ownEnv(), ENGINE_RUNTIME_JOB_DIR: job.directory }
  const holder = await holdAdmission(other.ws, {
    operation: 'scenario run',
    render: 'gpu',
    timed: true,
    inside: engineCaller(rootContext(other.ws, { env })),
  })

  let timed = false
  const waiting = (async () => {
    await draw(timing.ws, 'gpu', engineCaller(rootContext(timing.ws)))
    timed = true
  })()
  await until(() => said.mock.calls.length > 0)
  expect(String(defined(said.mock.calls[0])[0])).toMatch(
    new RegExp(
      `^frame timing: waiting .* for the GPU, which scenario run \\(job ${job.record.id}, pid \\d+`,
      'u',
    ),
  )
  // A copy drawn in software or headless leaves the card alone, and a launch inside the holder's
  // admission shares its lease.
  await expect(draw(timing.ws, 'software', engineCaller(rootContext(timing.ws)))).resolves.toBe(
    true,
  )
  await expect(draw(other.ws, 'gpu', holder.held, 'engine run')).resolves.toBe(true)
  expect(timed).toBe(false)

  await holder.release()
  await waiting
  expect(timed).toBe(true)
  job.finish('passed', null)
})

it('each test takes the GPU lease in a pool of its own, so a holder in another test’s never makes it wait', async () => {
  const timing = setup()
  const other = setup()
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // The suite-wide pools every test file once shared, as a test in another file would hold them.
  const elsewhere = fakeMachine({ pools: join(scratch, 'slots') })
  const holder = await holdAdmission(other.ws, {
    operation: 'render run',
    render: 'gpu',
    timed: true,
    inside: engineCaller(rootContext(other.ws), elsewhere),
  })
  const went = await Promise.race([
    draw(timing.ws, 'gpu', engineCaller(rootContext(timing.ws))),
    Bun.sleep(2000).then(() => false),
  ])
  await holder.release()
  expect(went).toBe(true)
  expect(said).not.toHaveBeenCalled()
})
