// A drawn run started inside a wrapper job, as network run starts render run: the wrapper's
// cancel must stop it before it starts its process.

import { run, type Workspace } from '@benfeather-skills/engine-runtime'
import { vi } from 'vitest'
import { z } from 'zod'

import { withTurn } from '../../src/core/engine-admission.ts'
import { Job } from '../../src/core/jobs.ts'
import { define, execute } from '../../src/core/operations.ts'

define({
  name: 'fixture drawn run',
  description: 'A drawn run that touches `started` once it has the GPU and its checkout back.',
  schema: z.object({}).strict(),
  job: true,
  exclusive: true,
  handler: (ctx) =>
    withTurn(ctx, { operation: 'fixture drawn run', render: 'gpu' }, async (now) => {
      await run(['touch', 'started'], { cwd: now.ws.root, env: now.env, signal: now.signal })
      return null
    }),
})

/**
 * Starts the fixture drawn run in `ws` inside a wrapper job, its process environment naming the
 * wrapper's job as a godot-cli command the wrapper started sees it; unstub the env afterwards.
 * @param ws - The checkout.
 * @returns What it gives.
 */
export function innerDrawnRun(ws: Readonly<Workspace>): {
  readonly wrapper: Job
  readonly inner: ReturnType<typeof execute>
} {
  const wrapper = new Job(ws, 'network run', {})
  vi.stubEnv('ENGINE_RUNTIME_JOB_DIR', wrapper.directory)
  return { wrapper, inner: execute('fixture drawn run', {}, ws.root) }
}
