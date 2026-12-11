// A project's operations: one holding the checkout lease takes --mode gpu, so the GPU captures it
// starts inherit the GPU lease rather than fail GPU_NOT_INHERITED.
import { gpuPool, poolStatus } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { withTurn } from '../../src/core/engine-admission.ts'
import { execute, operations, z, type Context } from '../../src/core/operations.ts'
import { defineProjectOperation } from '../../src/core/project-operation.ts'
import { fixture } from '../support/fixtures.ts'

const names: string[] = []
const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const name of names.splice(0)) operations.delete(name)
  for (const f of fixtures.splice(0)) f.close()
})

/** What a project operation's handler saw: its input, and whether it held the GPU lease. */
type Seen = Readonly<{ input: unknown; gpu: boolean }>

/**
 * Whether a GPU capture started in `ctx` draws under a GPU grant its operation holds, adding no
 * holder of its own; false when it takes the GPU itself, or is refused (GPU_NOT_INHERITED).
 * @param ctx - The operation's context.
 * @returns Whether a GPU capture started in `ctx` draws under a GPU grant its operation holds.
 */
async function capturesInherit(ctx: Context): Promise<boolean> {
  try {
    return await withTurn(ctx, { operation: 'capture', render: 'gpu' }, () =>
      Promise.resolve(
        poolStatus(gpuPool()).holders.every((holder) => holder.operation !== 'capture'),
      ),
    )
  } catch (error) {
    expect(error).toMatchObject({ code: 'GPU_NOT_INHERITED' })
    return false
  }
}

/**
 * Defines a project operation named `name` with `options`, recording what its handler saw.
 * @param name - The name.
 * @param options - Its options.
 * @returns The seen list.
 */
function project(
  name: string,
  options: Readonly<{ job?: boolean; exclusive?: boolean; schema?: z.ZodObject }> = {},
): Seen[] {
  const seen: Seen[] = []
  defineProjectOperation({
    name,
    description: 'Project fixture.',
    schema: options.schema ?? z.object({ level: z.string().default('arena') }).strict(),
    ...(options.job === undefined ? {} : { job: options.job }),
    ...(options.exclusive === undefined ? {} : { exclusive: options.exclusive }),
    handler: async (ctx: Context, input: unknown) => {
      seen.push({ input, gpu: await capturesInherit(ctx) })
      return null
    },
  })
  names.push(name)
  return seen
}

function root(): string {
  const f = fixture()
  fixtures.push(f)
  return f.ws.root
}

it("a project's exclusive operation run with --mode gpu holds the GPU lease and hands it down", async () => {
  const seen = project('shots take', { job: true })
  for (const timed of [false, true])
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    expect((await execute('shots take', { mode: 'gpu', timed }, root())).error).toBeNull()
  const drawn = { input: { level: 'arena' }, gpu: true }
  expect(seen).toEqual([drawn, drawn])
})

it("a project's exclusive operation takes no GPU lease by default, and says how to take one", async () => {
  const seen = project('shots take', { job: true })
  expect((await execute('shots take', { level: 'hub' }, root())).error).toBeNull()
  expect(seen).toEqual([{ input: { level: 'hub' }, gpu: false }])
  expect(operations.get('shots take')?.description).toMatch(/Project fixture\. .*--mode gpu/u)
})

it("a project's operation holding no checkout lease, or with a mode of its own, gets no GPU mode", async () => {
  project('shots list')
  expect((await execute('shots list', { mode: 'gpu' }, root())).error?.code).toBe(
    'INVALID_ARGUMENT',
  )
  const seen = project('shots draw', {
    job: true,
    schema: z.object({ mode: z.enum(['fast', 'gpu']) }).strict(),
  })
  expect((await execute('shots draw', { mode: 'gpu' }, root())).error).toBeNull()
  expect(seen).toEqual([{ input: { mode: 'gpu' }, gpu: false }])
})
