// A drawn run started inside a wrapper job, as network run starts render run: the wrapper's
// cancel must stop it before it starts its process.

import { Job, run, type Workspace } from 'dev-runtime'
import { vi } from 'vitest'
import { z } from 'zod'

import { withGpuTurn } from '../../src/core/gpu-turn.ts'
import { define, execute } from '../../src/core/operations.ts'

define({
  name: 'fixture drawn run',
  description: 'A drawn run that touches `started` once it has the GPU and its checkout back.',
  schema: z.object({}).strict(),
  job: true,
  exclusive: true,
  handler: (ctx) =>
    withGpuTurn(ctx, 'gpu', ctx, async (env) => {
      await run(['touch', 'started'], { cwd: ctx.ws.root, env, signal: ctx.signal })
      return null
    }),
})

/**
 * Starts the fixture drawn run in `ws` inside a wrapper job, its process environment naming the
 * wrapper's job as a godot-dev command the wrapper started sees it; unstub the env afterwards.
 */
export function innerDrawnRun(ws: Readonly<Workspace>): {
  readonly wrapper: Job
  readonly inner: ReturnType<typeof execute>
} {
  const wrapper = new Job(ws, 'network run', {})
  vi.stubEnv('GODOT_DEV_JOB_DIR', wrapper.directory)
  return { wrapper, inner: execute('fixture drawn run', {}, ws.root) }
}
