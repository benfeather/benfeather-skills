import { afterEach, expect, it } from 'vitest'

import { operations } from '../../src/core/operations.ts'
import { stagedExtensionScope } from '../../src/core/staged-extension-scope.ts'
import { withStagedExtensions } from '../../src/core/with-staged-extensions.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it("a staged gate's extension defines its operations in the gate's own registry, not the process's", async () => {
  const f = fixture()
  fixtures.push(f)
  f.write(
    'extension.ts',
    "import { define, z } from 'godot-cli'\ndefine({ name: 'fixture staged', description: 'A staged fixture.', schema: z.object({}), handler: () => 'ok' })\n",
  )
  f.write('godot-cli.json', JSON.stringify({ devShell: 'none', extensions: ['extension.ts'] }))
  const seen = await withStagedExtensions(f.ws, () =>
    Promise.resolve(stagedExtensionScope.getStore()?.operations.has('fixture staged')),
  )
  expect(seen).toBe(true)
  expect(operations.has('fixture staged')).toBe(false)
})
