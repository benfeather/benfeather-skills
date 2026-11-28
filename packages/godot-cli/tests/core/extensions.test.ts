import { readlinkSync } from 'node:fs'
import { join } from 'node:path'

import { listJobs } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { toolRoot } from '../../src/core/config.ts'
import { loadExtensions } from '../../src/core/extensions.ts'
import { lease } from '../../src/core/locks.ts'
import { execute, operations, z } from '../../src/core/operations.ts'
import { fixture, defined } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it("a project's extension defines operations with the toolkit's zod, loaded once", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'extension.ts',
    `import { define, z } from 'godot-dev'
define({
  name: 'fixture shout',
  description: 'Extension fixture',
  schema: z.object({ text: z.string() }).strict(),
  handler: (_ctx, input) => input.text.toUpperCase(),
})
`,
  )
  f.write('godot-dev.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  await loadExtensions(f.ws)
  await loadExtensions(f.ws)
  const op = defined(operations.get('fixture shout'))
  expect(z.toJSONSchema(op.schema)).toMatchObject({ required: ['text'] })
  expect(await execute('fixture shout', { text: 'earwig' }, f.ws.root)).toMatchObject({
    ok: true,
    data: 'EARWIG',
  })
  expect(readlinkSync(join(f.ws.root, 'node_modules/godot-dev'))).toBe(toolRoot)
})

it('a bundled extension loads by its godot-dev/ name; an unknown one is refused', async () => {
  const f = fixture()
  fixtures.push(f)
  f.write('godot-dev.json', JSON.stringify({ devShell: 'none', extensions: ['godot-dev/merge'] }))
  await loadExtensions(f.ws)
  expect(operations.has('merge check')).toBe(true)
  f.write('godot-dev.json', JSON.stringify({ devShell: 'none', extensions: ['godot-dev/nope'] }))
  await expect(loadExtensions(f.ws)).rejects.toMatchObject({ code: 'UNKNOWN_EXTENSION' })
})

it("a project's job-backed operation queues for the checkout lease and hands it to its children", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'extension.ts',
    `import { define, z } from 'godot-dev'
define({
  name: 'fixture sweep',
  description: 'Extension fixture: a job whose engine runs are godot-dev children',
  schema: z.object({}).strict(),
  job: true,
  handler: (ctx) => ctx.env['DEV_RUNTIME_ADMISSION'] !== undefined,
})
define({
  name: 'fixture sheet',
  description: 'Extension fixture: a job that leaves the checkout alone',
  schema: z.object({}).strict(),
  job: true,
  exclusive: false,
  handler: () => null,
})
`,
  )
  f.write('godot-dev.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'scenario run')
  const running = execute('fixture sweep', {}, f.ws.root, { inLine: true })
  let queued = listJobs(f.ws)[0]
  while (queued === undefined) {
    await Bun.sleep(20)
    queued = listJobs(f.ws)[0]
  }
  expect(queued).toMatchObject({ operation: 'fixture sweep', state: 'queued' })
  release()
  // Its children (an inner engine run) take the lease it holds rather than wait on it.
  expect(await running).toMatchObject({ ok: true, data: true })
  expect(defined(operations.get('fixture sheet')).exclusive).toBe(false)
})
