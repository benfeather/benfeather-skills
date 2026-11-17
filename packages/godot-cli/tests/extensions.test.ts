import { readlinkSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { toolRoot } from '../src/core/config.ts'
import { loadExtensions } from '../src/core/extensions.ts'
import { execute, operations, z } from '../src/core/operations.ts'
import { fixture, defined } from './fixtures.ts'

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
  f.write('godot-dev.json', JSON.stringify({ devShell: 'none', extensions: ['godot-dev/usage'] }))
  await loadExtensions(f.ws)
  expect(operations.has('usage')).toBe(true)
  f.write('godot-dev.json', JSON.stringify({ devShell: 'none', extensions: ['godot-dev/nope'] }))
  await expect(loadExtensions(f.ws)).rejects.toMatchObject({ code: 'UNKNOWN_EXTENSION' })
})
