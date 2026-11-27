// A project's operations: one holding the checkout lease takes --mode gpu, so the GPU captures it
// starts inherit the GPU lease rather than fail GPU_NOT_INHERITED.
import { enclosingAdmission } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { insideOf } from '../../src/core/engine-admission.ts'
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

/** Defines a project operation named `name` with `options`, recording what its handler saw. */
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
    handler: (ctx: Context, input: unknown) => {
      seen.push({ input, gpu: enclosingAdmission(insideOf(ctx))?.gpu === true })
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
  const result = await execute('shots take', { mode: 'gpu' }, root())
  expect(result.error).toBeNull()
  expect(seen).toEqual([{ input: { level: 'arena' }, gpu: true }])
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

/** A shortcut's answer: the hub level is settled without a run, any other level runs. */
const hubSettled = (input: Readonly<{ level: string }>) =>
  input.level === 'hub' ? { settled: input } : undefined

it("a project's exclusive operation keeps its shortcut, asked of its own input without the mode", async () => {
  defineProjectOperation({
    name: 'shots settle',
    description: 'Project fixture.',
    schema: z.object({ level: z.string().default('arena') }).strict(),
    job: true,
    shortcut: (_ws, input) => hubSettled(input),
    handler: () => 'ran',
  })
  names.push('shots settle')
  const settled = await execute('shots settle', { level: 'hub', mode: 'gpu' }, root())
  expect(settled).toMatchObject({ data: { settled: { level: 'hub' } }, jobId: null })
  expect((await execute('shots settle', {}, root())).data).toBe('ran')
})
