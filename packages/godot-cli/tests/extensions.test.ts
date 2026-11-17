import { afterEach, expect, test } from 'vitest'

import { execute, loadExtensions, operations, z } from '../src/core/operations.ts'
import { fixture, checkout } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

test("a project's extension defines operations with the toolkit's zod, loaded once", async () => {
  const f = fixture()
  fixtures.push(f)
  const toolkit = JSON.stringify(`${checkout}/tools/core/operations.ts`)
  f.write(
    'extension.ts',
    `import { define, z } from ${toolkit}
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
  const op = operations.get('fixture shout')!
  expect(z.toJSONSchema(op.schema)).toMatchObject({ required: ['text'] })
  expect(await execute('fixture shout', { text: 'earwig' }, f.ws.root)).toMatchObject({
    ok: true,
    data: 'EARWIG',
  })
})
